import type { ApiEndpointDoc } from '../../functions/_shared/openapi';
import { isSupabaseConfigured, supabase } from './supabase';

export interface ApiKeyRecord {
  id: string;
  name: string;
  key_prefix: string;
  rate_limit_rpm: number;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface CreatedApiKey {
  id: string;
  name: string;
  key_prefix: string;
  key: string;
  rate_limit_rpm: number;
  created_at: string;
}

export const MAX_ACTIVE_API_KEYS = 5;

export async function fetchUserApiKeys(userId: string): Promise<ApiKeyRecord[]> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase is not configured.');
  }
  const { data, error } = await supabase
    .from('api_keys')
    .select('id, name, key_prefix, rate_limit_rpm, last_used_at, revoked_at, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (error) throw new Error(error.message);
  return (data ?? []) as ApiKeyRecord[];
}

export async function createUserApiKey(name: string): Promise<CreatedApiKey> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase is not configured.');
  }
  const cleanName = name.trim();
  if (!cleanName || cleanName.length > 64) {
    throw new Error('Key label must be between 1 and 64 characters.');
  }
  const { data, error } = await supabase.rpc('create_api_key', { p_name: cleanName });
  if (error) throw new Error(error.message);
  const record = data as unknown as CreatedApiKey | null;
  if (!record || typeof record.key !== 'string' || typeof record.id !== 'string') {
    throw new Error('Unexpected response when generating API key.');
  }
  return record;
}

export async function revokeUserApiKey(keyId: string): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase is not configured.');
  }
  const { data, error } = await supabase.rpc('revoke_api_key', { p_key_id: keyId });
  if (error) throw new Error(error.message);
  return Boolean(data);
}

export function buildEndpointPath(doc: ApiEndpointDoc, paramValues: Record<string, string>): string {
  let path = doc.path;
  const query = new URLSearchParams();

  for (const param of doc.parameters) {
    const raw = (paramValues[param.name] ?? param.defaultValue ?? '').trim();
    if (param.in === 'path') {
      const slugValue = raw || param.defaultValue || 'severance';
      path = path.replace(`{${param.name}}`, encodeURIComponent(slugValue));
    } else if (raw) {
      query.set(param.name, raw);
    }
  }

  const qs = query.toString();
  return qs ? `${path}?${qs}` : path;
}

export function buildCurlSnippet(
  origin: string,
  pathWithQuery: string,
  authRequired: boolean,
  visibleKey?: string,
): string {
  const base = origin.replace(/\/$/, '');
  const fullUrl = `${base}${pathWithQuery}`;
  if (!authRequired) {
    return `curl -s "${fullUrl}"`;
  }
  const keyPlaceholder = visibleKey && visibleKey.trim() ? visibleKey.trim() : 'YOUR_TV_ARENA_API_KEY';
  return `curl -s -H "X-API-Key: ${keyPlaceholder}" "${fullUrl}"`;
}
