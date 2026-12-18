import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildOpenApiSpec } from '../../functions/_shared/openapi';
import { resetInMemoryRateLimits, type KvNamespaceLike } from '../../functions/v1/_shared/rateLimit';
import { sha256Hex } from '../../functions/v1/_shared/apiAuth';
import { handlePublicApiRequest } from '../../functions/v1/_shared/http';
import { leaderboardSpec } from '../../functions/v1/leaderboard';
import { showTelemetrySpec } from '../../functions/v1/shows/[slug]/telemetry';
import { breakoutsSpec } from '../../functions/v1/breakouts';
import { onRequest as openapiOnRequest } from '../../functions/v1/openapi.json';
import { onRequest as catchallOnRequest } from '../../functions/v1/[[path]]';
import type { ApiEnv } from '../../functions/v1/_shared/supabaseRest';

const VALID_KEY = 'tva_live_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
const SECOND_KEY = 'tva_live_ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ';
const KEY_ID_1 = '11111111-1111-4111-8111-111111111111';
const KEY_ID_2 = '22222222-2222-4222-8222-222222222222';

function createMockKv(): KvNamespaceLike {
  const store = new Map<string, string>();
  return {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    put: vi.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
  };
}

function createMockCache(): Cache {
  const store = new Map<string, Response>();
  return {
    match: vi.fn(async (req: RequestInfo | URL) => {
      const key = typeof req === 'string' ? req : req instanceof URL ? req.toString() : req.url;
      return store.get(key)?.clone();
    }),
    put: vi.fn(async (req: RequestInfo | URL, res: Response) => {
      const key = typeof req === 'string' ? req : req instanceof URL ? req.toString() : req.url;
      store.set(key, res.clone());
    }),
    delete: vi.fn(async (req: RequestInfo | URL) => {
      const key = typeof req === 'string' ? req : req instanceof URL ? req.toString() : req.url;
      return store.delete(key);
    }),
  } as unknown as Cache;
}

const baseEnv: ApiEnv = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_ANON_KEY: 'test-anon-key',
};

describe('Public Versioned REST API (/v1/*)', () => {
  beforeEach(() => {
    resetInMemoryRateLimits();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetInMemoryRateLimits();
  });

  it('returns 204 CORS preflight on OPTIONS and 405 on non-GET methods', async () => {
    const preflight = await handlePublicApiRequest(
      { request: new Request('https://tv-arena.test/v1/leaderboard', { method: 'OPTIONS' }), env: baseEnv, cache: null },
      leaderboardSpec,
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('*');

    const postRes = await handlePublicApiRequest(
      { request: new Request('https://tv-arena.test/v1/leaderboard', { method: 'POST' }), env: baseEnv, cache: null },
      leaderboardSpec,
    );
    expect(postRes.status).toBe(405);
    expect(postRes.headers.get('allow')).toContain('GET');
  });

  it('returns 503 when Supabase is not configured', async () => {
    const res = await handlePublicApiRequest(
      {
        request: new Request('https://tv-arena.test/v1/leaderboard', {
          headers: { 'X-API-Key': VALID_KEY },
        }),
        env: {},
        cache: null,
      },
      leaderboardSpec,
    );
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('service_unavailable');
  });

  it('rejects missing, malformed, and revoked API keys with 401', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const missing = await handlePublicApiRequest(
      { request: new Request('https://tv-arena.test/v1/leaderboard'), env: baseEnv, cache: null },
      leaderboardSpec,
    );
    expect(missing.status).toBe(401);
    expect(missing.headers.get('www-authenticate')).toContain('Bearer');
    expect(fetchSpy).not.toHaveBeenCalled();

    const malformed = await handlePublicApiRequest(
      {
        request: new Request('https://tv-arena.test/v1/leaderboard', {
          headers: { Authorization: 'Bearer not_a_valid_key' },
        }),
        env: baseEnv,
        cache: null,
      },
      leaderboardSpec,
    );
    expect(malformed.status).toBe(401);
    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ valid: false }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const revoked = await handlePublicApiRequest(
      {
        request: new Request('https://tv-arena.test/v1/leaderboard', {
          headers: { 'X-API-Key': VALID_KEY },
        }),
        env: baseEnv,
        cache: null,
      },
      leaderboardSpec,
    );
    expect(revoked.status).toBe(401);
    const revokedJson = (await revoked.json()) as { error: { code: string } };
    expect(revokedJson.error.code).toBe('invalid_api_key');
  });

  it('hashes raw keys with SHA-256 before verifying and serves /v1/leaderboard schema', async () => {
    const expectedHash = await sha256Hex(VALID_KEY);
    const seenRpcBodies: string[] = [];
    const seenUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.includes('/rpc/verify_api_key')) {
        seenRpcBodies.push(String(init?.body || ''));
        return new Response(
          JSON.stringify({ valid: true, key_id: KEY_ID_1, rate_limit_rpm: 60 }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/rest/v1/series_leaderboard')) {
        return new Response(
          JSON.stringify([
            {
              id: '00000000-0000-4000-8000-000000000001',
              tmdb_id: 95396,
              slug: 'severance',
              title: 'Severance',
              network: 'Apple TV+',
              network_group: 'Apple TV+',
              genre_group: 'Drama & Sci-Fi',
              release_years: '2024–2025',
              current_7d_score: 145000,
              previous_7d_score: 120000,
              delta_pct: 20.83,
              rank: 1,
            },
          ]),
          {
            status: 200,
            headers: {
              'content-type': 'application/json',
              'content-range': '0-0/42',
            },
          },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const res = await handlePublicApiRequest(
      {
        request: new Request(
          'https://tv-arena.test/v1/leaderboard?platform=Apple+TV%2B&sort=growth&limit=10&offset=0',
          { headers: { Authorization: `Bearer ${VALID_KEY}` } },
        ),
        env: baseEnv,
        cache: null,
      },
      leaderboardSpec,
    );

    expect(res.status).toBe(200);
    expect(seenRpcBodies[0]).toBe(JSON.stringify({ p_key_hash: expectedHash }));
    expect(seenRpcBodies[0]).not.toContain(VALID_KEY);
    expect(seenUrls.some((u) => u.includes('network_group=ilike.Apple+TV%2B'))).toBe(true);
    expect(res.headers.get('x-ratelimit-limit')).toBe('60');
    expect(res.headers.get('x-ratelimit-remaining')).toBe('59');
    expect(res.headers.get('x-ratelimit-reset')).toMatch(/^\d+$/);
    expect(res.headers.get('x-cache')).toBe('MISS');

    const body = (await res.json()) as {
      data: Array<Record<string, unknown>>;
      meta: Record<string, unknown>;
    };
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toEqual({
      id: '00000000-0000-4000-8000-000000000001',
      tmdb_id: 95396,
      slug: 'severance',
      title: 'Severance',
      network: 'Apple TV+',
      network_group: 'Apple TV+',
      genre_group: 'Drama & Sci-Fi',
      release_years: '2024–2025',
      rank: 1,
      current_7d_score: 145000,
      previous_7d_score: 120000,
      delta_pct: 20.83,
    });
    expect(body.meta).toMatchObject({
      total: 42,
      limit: 10,
      offset: 0,
      sort: 'growth',
      filters: { platform: 'Apple TV+', genre: null, q: null },
    });
  });

  it('enforces KV rate limits with X-RateLimit-* and 429 Retry-After headers, plus memory fallback', async () => {
    const kv = createMockKv();
    const fixedNow = Date.UTC(2026, 11, 17, 10, 0, 15);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/rpc/verify_api_key')) {
        return new Response(
          JSON.stringify({ valid: true, key_id: KEY_ID_1, rate_limit_rpm: 2 }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'content-type': 'application/json', 'content-range': '0-0/0' },
      });
    });

    const envWithKv: ApiEnv = { ...baseEnv, API_RATE_LIMIT_KV: kv };

    const r1 = await handlePublicApiRequest(
      {
        request: new Request('https://tv-arena.test/v1/leaderboard', { headers: { 'X-API-Key': VALID_KEY } }),
        env: envWithKv,
        cache: null,
        nowMs: fixedNow,
      },
      leaderboardSpec,
    );
    expect(r1.status).toBe(200);
    expect(r1.headers.get('x-ratelimit-limit')).toBe('2');
    expect(r1.headers.get('x-ratelimit-remaining')).toBe('1');

    const r2 = await handlePublicApiRequest(
      {
        request: new Request('https://tv-arena.test/v1/leaderboard', { headers: { 'X-API-Key': VALID_KEY } }),
        env: envWithKv,
        cache: null,
        nowMs: fixedNow + 1000,
      },
      leaderboardSpec,
    );
    expect(r2.status).toBe(200);
    expect(r2.headers.get('x-ratelimit-remaining')).toBe('0');

    const r3 = await handlePublicApiRequest(
      {
        request: new Request('https://tv-arena.test/v1/leaderboard', { headers: { 'X-API-Key': VALID_KEY } }),
        env: envWithKv,
        cache: null,
        nowMs: fixedNow + 2000,
      },
      leaderboardSpec,
    );
    expect(r3.status).toBe(429);
    expect(r3.headers.get('x-ratelimit-remaining')).toBe('0');
    expect(Number(r3.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    const errBody = (await r3.json()) as { error: { code: string } };
    expect(errBody.error.code).toBe('rate_limited');

    // Without KV binding, in-memory fallback enforces limits independently per key
    const mem1 = await handlePublicApiRequest(
      {
        request: new Request('https://tv-arena.test/v1/leaderboard', { headers: { 'X-API-Key': VALID_KEY } }),
        env: baseEnv,
        cache: null,
        nowMs: fixedNow,
      },
      leaderboardSpec,
    );
    expect(mem1.status).toBe(200);
    expect(mem1.headers.get('x-ratelimit-remaining')).toBe('1');
  });

  it('caches authenticated responses safely without leaking rate-limit headers across keys', async () => {
    const cache = createMockCache();
    const hash1 = await sha256Hex(VALID_KEY);
    const hash2 = await sha256Hex(SECOND_KEY);
    let leaderboardCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/rpc/verify_api_key')) {
        const body = JSON.parse(String(init?.body || '{}')) as { p_key_hash?: string };
        if (body.p_key_hash === hash1) {
          return new Response(JSON.stringify({ valid: true, key_id: KEY_ID_1, rate_limit_rpm: 60 }), {
            status: 200,
          });
        }
        if (body.p_key_hash === hash2) {
          return new Response(JSON.stringify({ valid: true, key_id: KEY_ID_2, rate_limit_rpm: 30 }), {
            status: 200,
          });
        }
      }
      if (url.includes('/rest/v1/series_leaderboard')) {
        leaderboardCalls += 1;
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'content-range': '0-0/0' },
        });
      }
      return new Response('Not found', { status: 404 });
    });

    const first = await handlePublicApiRequest(
      {
        request: new Request('https://tv-arena.test/v1/leaderboard', { headers: { 'X-API-Key': VALID_KEY } }),
        env: baseEnv,
        cache,
      },
      leaderboardSpec,
    );
    expect(first.status).toBe(200);
    expect(first.headers.get('x-cache')).toBe('MISS');
    expect(first.headers.get('x-ratelimit-limit')).toBe('60');
    expect(leaderboardCalls).toBe(1);

    const second = await handlePublicApiRequest(
      {
        request: new Request('https://tv-arena.test/v1/leaderboard', { headers: { 'X-API-Key': SECOND_KEY } }),
        env: baseEnv,
        cache,
      },
      leaderboardSpec,
    );
    expect(second.status).toBe(200);
    expect(second.headers.get('x-cache')).toBe('HIT');
    expect(second.headers.get('x-ratelimit-limit')).toBe('30');
    expect(second.headers.get('x-ratelimit-remaining')).toBe('29');
    expect(leaderboardCalls).toBe(1);

    const cachedEntry = await cache.match(
      new Request('https://cache.tv-arena.internal/v1/leaderboard?sort=score&limit=50&offset=0'),
    );
    expect(cachedEntry?.headers.get('cache-control')).toContain('s-maxage=60');
  });

  it('accounts for bucket rollover in Retry-After when current bucket hits rate_limit_rpm = 1', async () => {
    const fixedNow = Date.UTC(2026, 11, 17, 10, 0, 15);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/rpc/verify_api_key')) {
        return new Response(JSON.stringify({ valid: true, key_id: KEY_ID_2, rate_limit_rpm: 1 }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    const ok = await handlePublicApiRequest(
      {
        request: new Request('https://tv-arena.test/v1/leaderboard', { headers: { 'X-API-Key': SECOND_KEY } }),
        env: baseEnv,
        cache: null,
        nowMs: fixedNow,
      },
      leaderboardSpec,
    );
    expect(ok.status).toBe(200);

    const limited = await handlePublicApiRequest(
      {
        request: new Request('https://tv-arena.test/v1/leaderboard', { headers: { 'X-API-Key': SECOND_KEY } }),
        env: baseEnv,
        cache: null,
        nowMs: fixedNow + 1000,
      },
      leaderboardSpec,
    );
    expect(limited.status).toBe(429);
    // 44s remaining in current bucket + 60s rollover cooldown for rpm=1
    expect(limited.headers.get('retry-after')).toBe('104');
  });

  it('serves /v1/shows/:slug/telemetry chronologically and respects reddit_observed nullability', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/rpc/verify_api_key')) {
        return new Response(JSON.stringify({ valid: true, key_id: KEY_ID_1, rate_limit_rpm: 60 }), {
          status: 200,
        });
      }
      if (url.includes('/rest/v1/series_leaderboard')) {
        return new Response(
          JSON.stringify([
            {
              id: 'show-uuid-1',
              tmdb_id: 95396,
              slug: 'severance',
              title: 'Severance',
              network: 'Apple TV+',
              network_group: 'Apple TV+',
              genre_group: 'Drama & Sci-Fi',
              release_years: '2024–2025',
              current_7d_score: 50000,
              previous_7d_score: 40000,
              delta_pct: 25,
              rank: 2,
            },
          ]),
          { status: 200 },
        );
      }
      if (url.includes('/rest/v1/series_daily_scores')) {
        // Descending from PostgREST; endpoint reverses to chronological ascending
        return new Response(
          JSON.stringify([
            { recorded_date: '2026-12-16', daily_score: 12000, wiki_views: 1200, reddit_comments: 0, reddit_upvotes: 0 },
            { recorded_date: '2026-12-15', daily_score: 15000, wiki_views: 1000, reddit_comments: 20, reddit_upvotes: 80 },
          ]),
          { status: 200 },
        );
      }
      if (url.includes('/rest/v1/series_daily_telemetry')) {
        return new Response(
          JSON.stringify([
            {
              recorded_date: '2026-12-16',
              reddit_comments: null,
              reddit_upvotes: null,
              reddit_observed: false,
              social_mentions: null,
              imdb_rating: 8.9,
              imdb_votes: 4200,
              imdb_episode: 'S02E05',
            },
            {
              recorded_date: '2026-12-15',
              reddit_comments: 20,
              reddit_upvotes: 80,
              reddit_observed: true,
              social_mentions: 500,
              imdb_rating: null,
              imdb_votes: null,
              imdb_episode: null,
            },
          ]),
          { status: 200 },
        );
      }
      if (url.includes('/rest/v1/series_recent_telemetry')) {
        return new Response(
          JSON.stringify([
            { daily_dates: ['2026-12-15', '2026-12-16'], daily_ranks: [1, 3] },
          ]),
          { status: 200 },
        );
      }
      if (url.includes('/rest/v1/series_signal_contributions')) {
        return new Response(
          JSON.stringify([
            {
              wiki_contribution: 22000,
              reddit_contribution: 5000,
              telemetry_days: 2,
              wiki_observed_days: 2,
              reddit_observed_days: 1,
              last_wiki_date: '2026-12-16',
              last_reddit_date: '2026-12-15',
            },
          ]),
          { status: 200 },
        );
      }
      if (url.includes('/rest/v1/series_events')) {
        return new Response(
          JSON.stringify([
            { event_date: '2025-01-17', kind: 'season_premiere', label: 'Season 2 Premiere', source: 'tmdb' },
          ]),
          { status: 200 },
        );
      }
      return new Response('[]', { status: 200 });
    });

    const res = await handlePublicApiRequest(
      {
        request: new Request('https://tv-arena.test/v1/shows/severance/telemetry?days=14', {
          headers: { 'X-API-Key': VALID_KEY },
        }),
        env: baseEnv,
        params: { slug: 'severance' },
        cache: null,
      },
      showTelemetrySpec,
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: {
        show: { slug: string; rank: number };
        telemetry: Array<{ date: string; rank: number | null; reddit_observed: boolean; reddit_comments: number | null; imdb_rating: number | null }>;
        events: Array<{ date: string; kind: string }>;
      };
      meta: { count: number; days: number };
    };
    expect(body.data.show.slug).toBe('severance');
    expect(body.meta).toMatchObject({ count: 2, days: 14 });
    expect(body.data.telemetry[0]).toMatchObject({
      date: '2026-12-15',
      rank: 1,
      reddit_observed: true,
      reddit_comments: 20,
    });
    expect(body.data.telemetry[1]).toMatchObject({
      date: '2026-12-16',
      rank: 3,
      reddit_observed: false,
      reddit_comments: null,
      imdb_rating: 8.9,
    });
    expect(body.data.events).toHaveLength(1);
  });

  it('returns 400 for invalid query params and 404 for unknown shows', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/rpc/verify_api_key')) {
        return new Response(JSON.stringify({ valid: true, key_id: KEY_ID_1, rate_limit_rpm: 60 }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    const badLimit = await handlePublicApiRequest(
      {
        request: new Request('https://tv-arena.test/v1/leaderboard?limit=500', {
          headers: { 'X-API-Key': VALID_KEY },
        }),
        env: baseEnv,
        cache: null,
      },
      leaderboardSpec,
    );
    expect(badLimit.status).toBe(400);

    const missingShow = await handlePublicApiRequest(
      {
        request: new Request('https://tv-arena.test/v1/shows/unknown-show/telemetry', {
          headers: { 'X-API-Key': VALID_KEY },
        }),
        env: baseEnv,
        params: { slug: 'unknown-show' },
        cache: null,
      },
      showTelemetrySpec,
    );
    expect(missingShow.status).toBe(404);

    const wildcardPlatform = await handlePublicApiRequest(
      {
        request: new Request('https://tv-arena.test/v1/leaderboard?platform=%25', {
          headers: { 'X-API-Key': VALID_KEY },
        }),
        env: baseEnv,
        cache: null,
      },
      leaderboardSpec,
    );
    expect(wildcardPlatform.status).toBe(400);
  });

  it('fails closed with 502 and X-Cache BYPASS when a telemetry sub-query fails', async () => {
    const cache = createMockCache();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/rpc/verify_api_key')) {
        return new Response(JSON.stringify({ valid: true, key_id: KEY_ID_1, rate_limit_rpm: 60 }), {
          status: 200,
        });
      }
      if (url.includes('/rest/v1/series_leaderboard')) {
        return new Response(
          JSON.stringify([
            {
              id: 'show-uuid-1',
              tmdb_id: 95396,
              slug: 'severance',
              title: 'Severance',
              network: 'Apple TV+',
              network_group: 'Apple TV+',
              genre_group: 'Drama & Sci-Fi',
              release_years: '2024–2025',
              current_7d_score: 50000,
              previous_7d_score: 40000,
              delta_pct: 25,
              rank: 2,
            },
          ]),
          { status: 200 },
        );
      }
      if (url.includes('/rest/v1/series_daily_telemetry')) {
        return new Response('upstream error', { status: 500 });
      }
      return new Response('[]', { status: 200 });
    });

    const res = await handlePublicApiRequest(
      {
        request: new Request('https://tv-arena.test/v1/shows/severance/telemetry', {
          headers: { 'X-API-Key': VALID_KEY },
        }),
        env: baseEnv,
        params: { slug: 'severance' },
        cache,
      },
      showTelemetrySpec,
    );
    expect(res.status).toBe(502);
    expect(res.headers.get('x-cache')).toBe('BYPASS');
    const cached = await cache.match(
      new Request('https://cache.tv-arena.internal/v1/shows/severance/telemetry?days=30'),
    );
    expect(cached).toBeUndefined();
  });

  it('serves flattened /v1/breakouts rows and validates filters', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/rpc/verify_api_key')) {
        return new Response(JSON.stringify({ valid: true, key_id: KEY_ID_1, rate_limit_rpm: 60 }), {
          status: 200,
        });
      }
      if (url.includes('/rest/v1/series_breakouts')) {
        return new Response(
          JSON.stringify([
            {
              series_id: 'show-uuid-1',
              detected_date: '2026-12-16',
              signal: 'wiki',
              value: 45200,
              baseline_mean: 12400.5,
              baseline_std: 3100.25,
              pct_over_baseline: 264.5,
              reason: 'Spike detected',
              series: {
                slug: 'severance',
                title: 'Severance',
                network: 'Apple TV+',
                network_group: 'Apple TV+',
                genre_group: 'Drama & Sci-Fi',
              },
            },
          ]),
          { status: 200, headers: { 'content-range': '0-0/1' } },
        );
      }
      return new Response('[]', { status: 200 });
    });

    const okRes = await handlePublicApiRequest(
      {
        request: new Request('https://tv-arena.test/v1/breakouts?days=14&signal=wiki', {
          headers: { 'X-API-Key': VALID_KEY },
        }),
        env: baseEnv,
        cache: null,
      },
      breakoutsSpec,
    );
    expect(okRes.status).toBe(200);
    const body = (await okRes.json()) as { data: Array<Record<string, unknown>>; meta: Record<string, unknown> };
    expect(body.data[0]).toMatchObject({
      slug: 'severance',
      title: 'Severance',
      signal: 'wiki',
      pct_over_baseline: 264.5,
    });
    expect(body.meta).toMatchObject({ total: 1, days: 14, filters: { signal: 'wiki', slug: null } });

    const badSignal = await handlePublicApiRequest(
      {
        request: new Request('https://tv-arena.test/v1/breakouts?signal=bad!sig', {
          headers: { 'X-API-Key': VALID_KEY },
        }),
        env: baseEnv,
        cache: null,
      },
      breakoutsSpec,
    );
    expect(badSignal.status).toBe(400);
  });

  it('serves unauthenticated OpenAPI 3.1.0 spec and JSON 404 on unknown /v1 routes', async () => {
    const specRes = await openapiOnRequest({
      request: new Request('https://preview.tv-arena.pages.dev/v1/openapi.json'),
      env: {},
      params: {},
    });
    expect(specRes.status).toBe(200);
    expect(specRes.headers.get('cache-control')).toContain('public');
    const spec = (await specRes.json()) as ReturnType<typeof buildOpenApiSpec>;
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.servers[0].url).toBe('https://preview.tv-arena.pages.dev');
    expect(Object.keys(spec.paths)).toEqual([
      '/v1/leaderboard',
      '/v1/shows/{slug}/telemetry',
      '/v1/breakouts',
      '/v1/openapi.json',
    ]);

    const notFoundRes = await catchallOnRequest({
      request: new Request('https://preview.tv-arena.pages.dev/v1/unknown'),
      env: {},
      params: { path: ['unknown'] },
    });
    expect(notFoundRes.status).toBe(404);
    const err = (await notFoundRes.json()) as { error: { code: string } };
    expect(err.error.code).toBe('not_found');
  });
});
