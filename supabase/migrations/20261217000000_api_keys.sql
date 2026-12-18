-- Public REST API key management & SHA-256 verification (#200).
-- Rollback:
--   DROP FUNCTION IF EXISTS public.verify_api_key(TEXT);
--   DROP FUNCTION IF EXISTS public.revoke_api_key(UUID);
--   DROP FUNCTION IF EXISTS public.create_api_key(TEXT);
--   DROP TABLE IF EXISTS public.api_keys;

BEGIN;

SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';

CREATE TABLE public.api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  rate_limit_rpm BIGINT NOT NULL DEFAULT 60,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT api_keys_name_length CHECK (char_length(btrim(name)) BETWEEN 1 AND 64),
  CONSTRAINT api_keys_name_no_control_chars CHECK (name !~ '[\x00-\x1F\x7F]'),
  CONSTRAINT api_keys_prefix_format CHECK (key_prefix ~ '^tva_live_[A-Za-z0-9_-]{6}$'),
  CONSTRAINT api_keys_hash_format CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT api_keys_rate_limit_range CHECK (rate_limit_rpm BETWEEN 1 AND 600)
);

CREATE INDEX idx_api_keys_user_created ON public.api_keys (user_id, created_at DESC);
CREATE INDEX idx_api_keys_active_hash ON public.api_keys (key_hash) WHERE revoked_at IS NULL;

ALTER TABLE public.api_keys ENABLE ROW LEVEL SECURITY;

-- Column-level security: key_hash is never exposed to client roles, and writes go through RPCs only.
REVOKE ALL ON TABLE public.api_keys FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT (id, user_id, name, key_prefix, rate_limit_rpm, last_used_at, revoked_at, created_at)
  ON public.api_keys TO authenticated;
GRANT SELECT, UPDATE (last_used_at) ON TABLE public.api_keys TO service_role;

CREATE POLICY "Users can read own api keys"
  ON public.api_keys
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

CREATE FUNCTION public.create_api_key(p_name TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean_name TEXT := btrim(COALESCE(p_name, ''));
  v_hex TEXT;
  v_token TEXT;
  v_raw_key TEXT;
  v_prefix TEXT;
  v_hash TEXT;
  v_row public.api_keys%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to create an API key';
  END IF;

  IF char_length(v_clean_name) < 1 OR char_length(v_clean_name) > 64 OR v_clean_name ~ '[\x00-\x1F\x7F]' THEN
    RAISE EXCEPTION 'API key name must be 1 to 64 printable characters';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('api_keys:' || v_uid::text));

  IF (SELECT COUNT(*) FROM public.api_keys WHERE user_id = v_uid AND revoked_at IS NULL) >= 5 THEN
    RAISE EXCEPTION 'Active API key limit reached (max 5). Revoke an existing key first.';
  END IF;

  v_hex := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  v_token := replace(
    replace(
      replace(
        rtrim(encode(decode(v_hex, 'hex'), 'base64'), '='),
        '+', '-'
      ),
      '/', '_'
    ),
    E'\n', ''
  );
  v_raw_key := 'tva_live_' || v_token;
  v_prefix := left(v_raw_key, 15);
  v_hash := encode(sha256(convert_to(v_raw_key, 'UTF8')), 'hex');

  INSERT INTO public.api_keys (user_id, name, key_prefix, key_hash)
  VALUES (v_uid, v_clean_name, v_prefix, v_hash)
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'name', v_row.name,
    'key_prefix', v_row.key_prefix,
    'key', v_raw_key,
    'rate_limit_rpm', v_row.rate_limit_rpm,
    'created_at', v_row.created_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_api_key(TEXT) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_api_key(TEXT) TO authenticated;

CREATE FUNCTION public.revoke_api_key(p_key_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to revoke an API key';
  END IF;

  UPDATE public.api_keys
  SET revoked_at = now()
  WHERE id = p_key_id
    AND user_id = v_uid
    AND revoked_at IS NULL;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_api_key(UUID) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.revoke_api_key(UUID) TO authenticated;

CREATE FUNCTION public.verify_api_key(p_key_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
  v_rpm BIGINT;
  v_last_used TIMESTAMPTZ;
BEGIN
  IF p_key_hash IS NULL OR p_key_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('valid', FALSE);
  END IF;

  SELECT id, rate_limit_rpm, last_used_at
  INTO v_id, v_rpm, v_last_used
  FROM public.api_keys
  WHERE key_hash = p_key_hash
    AND revoked_at IS NULL;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', FALSE);
  END IF;

  IF v_last_used IS NULL OR v_last_used < now() - INTERVAL '5 minutes' THEN
    UPDATE public.api_keys
    SET last_used_at = now()
    WHERE id = v_id;
  END IF;

  RETURN jsonb_build_object(
    'valid', TRUE,
    'key_id', v_id,
    'rate_limit_rpm', v_rpm
  );
END;
$$;

REVOKE ALL ON FUNCTION public.verify_api_key(TEXT) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.verify_api_key(TEXT) TO anon, authenticated, service_role;

COMMIT;
