import { DEFAULT_RATE_LIMIT_RPM } from '../../_shared/openapi';
import { getSupabaseConfig, postgrestRpc, type ApiEnv } from './supabaseRest';

const API_KEY_PATTERN = /^tva_live_[A-Za-z0-9_-]{24,64}$/;
const textEncoder = new TextEncoder();

export type ApiKeyVerification =
  | { status: 'valid'; keyId: string; rateLimitRpm: number }
  | { status: 'invalid' }
  | { status: 'unconfigured' }
  | { status: 'error' };

export function extractApiKey(request: Request): string | null {
  const direct = request.headers.get('x-api-key');
  if (direct !== null) {
    const trimmed = direct.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  const auth = request.headers.get('authorization');
  if (!auth) return null;
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

export function isValidApiKeyFormat(rawKey: string): boolean {
  return API_KEY_PATTERN.test(rawKey);
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function verifyApiKey(rawKey: string, env: ApiEnv): Promise<ApiKeyVerification> {
  if (!isValidApiKeyFormat(rawKey)) {
    return { status: 'invalid' };
  }

  const config = getSupabaseConfig(env, { preferServiceRole: true });
  if (!config) {
    return { status: 'unconfigured' };
  }

  let keyHash: string;
  try {
    keyHash = await sha256Hex(rawKey);
  } catch {
    return { status: 'error' };
  }

  try {
    const res = await postgrestRpc<{ valid?: boolean; key_id?: string; rate_limit_rpm?: number }>(
      config,
      'verify_api_key',
      { p_key_hash: keyHash },
    );

    if (!res.ok) {
      return { status: 'error' };
    }
    if (!res.data || res.data.valid !== true || typeof res.data.key_id !== 'string') {
      return { status: 'invalid' };
    }

    const rpm = Number(res.data.rate_limit_rpm);
    return {
      status: 'valid',
      keyId: res.data.key_id,
      rateLimitRpm: Number.isFinite(rpm) && rpm > 0 ? rpm : DEFAULT_RATE_LIMIT_RPM,
    };
  } catch {
    return { status: 'error' };
  }
}
