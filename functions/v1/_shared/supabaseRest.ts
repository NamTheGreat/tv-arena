import type { KvNamespaceLike } from './rateLimit';

export interface ApiEnv {
  SUPABASE_URL?: string;
  VITE_SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  API_RATE_LIMIT_KV?: KvNamespaceLike;
}

export interface PagesFunctionContext<Env = ApiEnv> {
  request: Request;
  env: Env;
  params?: Record<string, string | string[] | undefined>;
}

export type ApiPagesHandler<Env = ApiEnv> = (
  context: PagesFunctionContext<Env>,
) => Response | Promise<Response>;

export interface SupabaseConfig {
  url: string;
  key: string;
}

export type IntParamResult =
  | { ok: true; value: number }
  | { ok: false; message: string };

export function getSupabaseConfig(
  env: ApiEnv,
  options: { preferServiceRole?: boolean } = {},
): SupabaseConfig | null {
  const url = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim().replace(/\/$/, '');
  const anonKey = (env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '').trim();
  const serviceKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const key = options.preferServiceRole && serviceKey ? serviceKey : anonKey;
  if (!url || !key) return null;
  return { url, key };
}

export function isValidSlug(value: string): boolean {
  return /^[a-z0-9-]+$/.test(value);
}

export function sanitizePostgrestSearch(value: string): string {
  return value.replace(/[*%_,()\\]/g, ' ').replace(/[\x00-\x1F\x7F]/g, '').trim().slice(0, 80);
}

export function sanitizeIlikeLiteral(value: string): string {
  return value.replace(/[\\%_*]/g, '').replace(/[\x00-\x1F\x7F]/g, '').trim();
}

export function parsePaginationParams(
  url: URL,
): { ok: true; limit: number; offset: number } | { ok: false; message: string } {
  const limit = parseIntParam(url.searchParams.get('limit'), 'limit', {
    defaultValue: 50,
    min: 1,
    max: 100,
  });
  if (!limit.ok) return { ok: false, message: limit.message };

  const offset = parseIntParam(url.searchParams.get('offset'), 'offset', {
    defaultValue: 0,
    min: 0,
    max: 10000,
  });
  if (!offset.ok) return { ok: false, message: offset.message };

  return { ok: true, limit: limit.value, offset: offset.value };
}

export const LEADERBOARD_ROW_SELECT =
  'id,tmdb_id,slug,title,network,network_group,genre_group,release_years,current_7d_score,previous_7d_score,delta_pct,rank';

export interface LeaderboardRow {
  id: string;
  tmdb_id: number;
  slug: string;
  title: string;
  network: string;
  network_group: string;
  genre_group: string;
  release_years: string;
  current_7d_score: number;
  previous_7d_score: number | null;
  delta_pct: number | null;
  rank: number | null;
}

export const toNullableNumber = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value);

export function serializeLeaderboardRow(row: LeaderboardRow) {
  return {
    id: row.id,
    tmdb_id: Number(row.tmdb_id),
    slug: row.slug,
    title: row.title,
    network: row.network,
    network_group: row.network_group,
    genre_group: row.genre_group,
    release_years: row.release_years,
    rank: toNullableNumber(row.rank),
    current_7d_score: Number(row.current_7d_score ?? 0),
    previous_7d_score: toNullableNumber(row.previous_7d_score),
    delta_pct: toNullableNumber(row.delta_pct),
  };
}

export function parseIntParam(
  raw: string | null,
  name: string,
  options: { defaultValue: number; min: number; max: number },
): IntParamResult {
  if (raw === null || raw.trim() === '') {
    return { ok: true, value: options.defaultValue };
  }
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    return { ok: false, message: `Query parameter '${name}' must be an integer.` };
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < options.min || parsed > options.max) {
    return {
      ok: false,
      message: `Query parameter '${name}' must be between ${options.min} and ${options.max}.`,
    };
  }
  return { ok: true, value: parsed };
}

export function parseContentRangeTotal(headerValue: string | null, fallbackCount: number): number {
  if (!headerValue) return fallbackCount;
  const slashIndex = headerValue.lastIndexOf('/');
  if (slashIndex === -1) return fallbackCount;
  const rawTotal = headerValue.slice(slashIndex + 1).trim();
  if (rawTotal === '*') return fallbackCount;
  const parsed = Number(rawTotal);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallbackCount;
}

export function utcDateOffset(daysAgo: number, now: Date = new Date()): string {
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  date.setUTCDate(date.getUTCDate() - daysAgo);
  return date.toISOString().slice(0, 10);
}

export async function postgrestGet<T>(
  config: SupabaseConfig,
  pathWithQuery: string,
  options: { countExact?: boolean } = {},
): Promise<{ ok: true; data: T; total: number | null } | { ok: false; status: number }> {
  const headers: Record<string, string> = {
    apikey: config.key,
    Authorization: `Bearer ${config.key}`,
    Accept: 'application/json',
  };
  if (options.countExact) {
    headers.Prefer = 'count=exact';
  }

  const response = await fetch(`${config.url}/rest/v1/${pathWithQuery}`, { headers });
  if (!response.ok) {
    return { ok: false, status: response.status };
  }

  const data = (await response.json()) as T;
  const fallbackTotal = Array.isArray(data) ? data.length : null;
  const total = options.countExact
    ? parseContentRangeTotal(response.headers.get('content-range'), fallbackTotal ?? 0)
    : fallbackTotal;

  return { ok: true, data, total };
}

export async function postgrestRpc<T>(
  config: SupabaseConfig,
  fnName: string,
  args: Record<string, unknown>,
): Promise<{ ok: true; data: T } | { ok: false; status: number }> {
  const response = await fetch(`${config.url}/rest/v1/rpc/${encodeURIComponent(fnName)}`, {
    method: 'POST',
    headers: {
      apikey: config.key,
      Authorization: `Bearer ${config.key}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(args),
  });

  if (!response.ok) {
    return { ok: false, status: response.status };
  }
  const data = (await response.json()) as T;
  return { ok: true, data };
}
