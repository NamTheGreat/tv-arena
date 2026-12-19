import { extractApiKey, verifyApiKey } from './apiAuth';
import { consumeRateLimit, type RateLimitResult } from './rateLimit';
import { getSupabaseConfig, type ApiEnv, type SupabaseConfig } from './supabaseRest';

export const API_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, X-API-Key, Content-Type',
  'Access-Control-Expose-Headers':
    'X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After, X-Cache',
};

const BASE_SECURITY_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
};

const BASE_RESPONSE_HEADERS: Record<string, string> = {
  ...BASE_SECURITY_HEADERS,
  ...API_CORS_HEADERS,
};

export interface HandlerContext<TParams> {
  request: Request;
  env: ApiEnv;
  supabase: SupabaseConfig;
  params: TParams;
}

export type EndpointResult =
  | { status: 200; body: unknown }
  | { status: 404 | 502; code: string; message: string };

export interface EndpointSpec<TParams> {
  parseParams: (url: URL, routeParams: Record<string, string | string[] | undefined>) =>
    | { ok: true; value: TParams; cacheKeyPath: string }
    | { ok: false; status?: 400 | 404; code?: string; message: string };
  fetchData: (ctx: HandlerContext<TParams>) => Promise<EndpointResult>;
  edgeCacheTtlSeconds?: number;
}

export function buildHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(BASE_RESPONSE_HEADERS);
  if (extra) {
    if (extra instanceof Headers) {
      extra.forEach((value, key) => headers.set(key, value));
    } else if (Array.isArray(extra)) {
      for (let i = 0; i < extra.length; i++) {
        headers.set(extra[i][0], extra[i][1]);
      }
    } else {
      for (const key in extra) {
        if (Object.prototype.hasOwnProperty.call(extra, key)) {
          headers.set(key, extra[key]);
        }
      }
    }
  }
  return headers;
}

export function jsonResponse(
  body: unknown,
  options: { status?: number; headers?: HeadersInit; headOnly?: boolean } = {},
): Response {
  const status = options.status ?? 200;
  const headers = buildHeaders(options.headers);
  return new Response(options.headOnly ? null : JSON.stringify(body), { status, headers });
}

export function errorResponse(
  status: number,
  code: string,
  message: string,
  options: { headers?: HeadersInit; headOnly?: boolean } = {},
): Response {
  return jsonResponse(
    { error: { code, message } },
    { status, headers: options.headers, headOnly: options.headOnly },
  );
}

export function handleCorsPreflight(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      ...API_CORS_HEADERS,
      'Access-Control-Max-Age': '86400',
    },
  });
}

export function rateLimitHeaders(rl: RateLimitResult): Record<string, string> {
  return {
    'X-RateLimit-Limit': String(rl.limit),
    'X-RateLimit-Remaining': String(rl.remaining),
    'X-RateLimit-Reset': String(rl.resetUnixSeconds),
    ...(rl.allowed ? {} : { 'Retry-After': String(rl.retryAfterSeconds) }),
  };
}

export function getDefaultEdgeCache(): Cache | null {
  try {
    const cacheStorage = (globalThis as { caches?: { default?: Cache } }).caches;
    return cacheStorage?.default ?? null;
  } catch {
    return null;
  }
}

export async function handlePublicApiRequest<TParams>(
  context: {
    request: Request;
    env: ApiEnv;
    params?: Record<string, string | string[] | undefined>;
    cache?: Cache | null;
    nowMs?: number;
  },
  spec: EndpointSpec<TParams>,
): Promise<Response> {
  const { request, env, params = {} } = context;

  if (request.method === 'OPTIONS') {
    return handleCorsPreflight();
  }

  const headOnly = request.method === 'HEAD';
  if (request.method !== 'GET' && !headOnly) {
    return errorResponse(405, 'method_not_allowed', 'Only GET, HEAD, and OPTIONS are supported.', {
      headers: { Allow: 'GET, HEAD, OPTIONS' },
    });
  }

  const supabase = getSupabaseConfig(env);
  if (!supabase) {
    return errorResponse(
      503,
      'service_unavailable',
      'Supabase API credentials are not configured on this deployment.',
      { headOnly },
    );
  }

  const rawKey = extractApiKey(request);
  if (!rawKey) {
    return errorResponse(
      401,
      'unauthorized',
      'Missing API key. Pass X-API-Key or Authorization: Bearer <key>.',
      {
        headers: { 'WWW-Authenticate': 'Bearer realm="TV Arena API"' },
        headOnly,
      },
    );
  }

  const auth = await verifyApiKey(rawKey, env);
  if (auth.status === 'unconfigured') {
    return errorResponse(
      503,
      'service_unavailable',
      'Supabase API credentials are not configured on this deployment.',
      { headOnly },
    );
  }
  if (auth.status === 'error') {
    return errorResponse(502, 'upstream_error', 'Failed to verify API key.', { headOnly });
  }
  if (auth.status === 'invalid') {
    return errorResponse(401, 'invalid_api_key', 'Invalid or revoked API key.', {
      headers: { 'WWW-Authenticate': 'Bearer realm="TV Arena API"' },
      headOnly,
    });
  }

  const rateLimit = await consumeRateLimit(
    auth.keyId,
    auth.rateLimitRpm,
    env.API_RATE_LIMIT_KV,
    context.nowMs,
  );
  const rlHeaders = rateLimitHeaders(rateLimit);

  if (!rateLimit.allowed) {
    return errorResponse(
      429,
      'rate_limited',
      `Rate limit of ${rateLimit.limit} requests/minute exceeded. Retry after ${rateLimit.retryAfterSeconds}s.`,
      { headers: rlHeaders, headOnly },
    );
  }

  const url = new URL(request.url);
  const parsed = spec.parseParams(url, params);
  if (!parsed.ok) {
    return errorResponse(
      parsed.status ?? 400,
      parsed.code ?? 'bad_request',
      parsed.message,
      { headers: rlHeaders, headOnly },
    );
  }

  // Normalized internal cache URL excludes auth headers so cached public data can serve any valid key.
  const cache = context.cache !== undefined ? context.cache : getDefaultEdgeCache();
  const cacheRequest = new Request(`https://cache.tv-arena.internal${parsed.cacheKeyPath}`, {
    method: 'GET',
  });
  const sMaxAge = spec.edgeCacheTtlSeconds ?? 60;

  if (cache) {
    try {
      const cached = await cache.match(cacheRequest);
      if (cached) {
        const headers = buildHeaders({
          ...rlHeaders,
          'Cache-Control': 'private, max-age=60',
          Vary: 'Authorization, X-API-Key',
          'X-Cache': 'HIT',
        });
        return new Response(headOnly ? null : cached.body, { status: cached.status, headers });
      }
    } catch {
      // Cache lookup errors fall through to live query.
    }
  }

  let result: EndpointResult;
  try {
    result = await spec.fetchData({
      request,
      env,
      supabase,
      params: parsed.value,
    });
  } catch {
    return errorResponse(502, 'upstream_error', 'Failed to fetch telemetry from Supabase.', {
      headers: { ...rlHeaders, 'X-Cache': 'BYPASS' },
      headOnly,
    });
  }

  if (result.status !== 200) {
    return errorResponse(result.status, result.code, result.message, {
      headers: { ...rlHeaders, 'X-Cache': 'BYPASS' },
      headOnly,
    });
  }

  const serialized = JSON.stringify(result.body);
  if (cache) {
    try {
      await cache.put(
        cacheRequest,
        new Response(serialized, {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': `public, max-age=60, s-maxage=${sMaxAge}`,
          },
        }),
      );
    } catch {
      // Non-fatal if cache storage rejects write.
    }
  }

  const headers = buildHeaders({
    ...rlHeaders,
    'Cache-Control': 'private, max-age=60',
    Vary: 'Authorization, X-API-Key',
    'X-Cache': 'MISS',
  });
  return new Response(headOnly ? null : serialized, { status: 200, headers });
}
