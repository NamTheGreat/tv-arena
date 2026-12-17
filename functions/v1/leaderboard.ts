import { handlePublicApiRequest, type EndpointSpec } from './_shared/http';
import {
  parseIntParam,
  postgrestGet,
  sanitizePostgrestSearch,
  type ApiEnv,
  type ApiPagesHandler,
} from './_shared/supabaseRest';

type LeaderboardSort = 'score' | 'growth' | 'new';

interface LeaderboardParams {
  platform: string | null;
  genre: string | null;
  q: string | null;
  sort: LeaderboardSort;
  limit: number;
  offset: number;
}

interface LeaderboardRow {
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

function escapeIlikeLiteral(value: string): string {
  return value.replace(/[\\%_*]/g, '').trim();
}

export const leaderboardSpec: EndpointSpec<LeaderboardParams> = {
  parseParams(url) {
    const rawPlatform = url.searchParams.get('platform')?.trim() || null;
    const rawGenre = url.searchParams.get('genre')?.trim() || null;
    const rawSearch = url.searchParams.get('q') ? sanitizePostgrestSearch(url.searchParams.get('q')!) : '';
    const rawSort = (url.searchParams.get('sort') || 'score').trim().toLowerCase();

    if (!['score', 'growth', 'new'].includes(rawSort)) {
      return {
        ok: false,
        status: 400,
        code: 'bad_request',
        message: "Query parameter 'sort' must be one of: score, growth, new.",
      };
    }

    const limit = parseIntParam(url.searchParams.get('limit'), 'limit', {
      defaultValue: 50,
      min: 1,
      max: 100,
    });
    if (!limit.ok) return { ok: false, status: 400, message: limit.message };

    const offset = parseIntParam(url.searchParams.get('offset'), 'offset', {
      defaultValue: 0,
      min: 0,
      max: 10000,
    });
    if (!offset.ok) return { ok: false, status: 400, message: offset.message };

    if (rawPlatform && rawPlatform.length > 64) {
      return { ok: false, status: 400, message: "Query parameter 'platform' is too long." };
    }
    if (rawGenre && rawGenre.length > 64) {
      return { ok: false, status: 400, message: "Query parameter 'genre' is too long." };
    }

    const q = rawSearch.length > 0 ? rawSearch : null;
    const canonical = new URLSearchParams();
    if (rawPlatform) canonical.set('platform', rawPlatform.toLowerCase());
    if (rawGenre) canonical.set('genre', rawGenre.toLowerCase());
    if (q) canonical.set('q', q.toLowerCase());
    canonical.set('sort', rawSort);
    canonical.set('limit', String(limit.value));
    canonical.set('offset', String(offset.value));

    return {
      ok: true,
      value: {
        platform: rawPlatform,
        genre: rawGenre,
        q,
        sort: rawSort as LeaderboardSort,
        limit: limit.value,
        offset: offset.value,
      },
      cacheKeyPath: `/v1/leaderboard?${canonical.toString()}`,
    };
  },

  async fetchData({ supabase, params }) {
    const query = new URLSearchParams();
    query.set(
      'select',
      'id,tmdb_id,slug,title,network,network_group,genre_group,release_years,current_7d_score,previous_7d_score,delta_pct,rank',
    );

    if (params.platform) {
      const cleaned = escapeIlikeLiteral(params.platform);
      if (cleaned) query.set('network_group', `ilike.${cleaned}`);
    }
    if (params.genre) {
      const cleaned = escapeIlikeLiteral(params.genre);
      if (cleaned) query.set('genre_group', `ilike.${cleaned}`);
    }
    if (params.q) {
      query.set('title', `ilike.*${params.q}*`);
    }

    if (params.sort === 'growth') {
      query.set('order', 'delta_pct.desc.nullslast,current_7d_score.desc,title.asc');
    } else if (params.sort === 'new') {
      query.set('delta_pct', 'is.null');
      query.set('order', 'current_7d_score.desc,title.asc');
    } else {
      query.set('order', 'rank.asc,title.asc');
    }

    query.set('limit', String(params.limit));
    query.set('offset', String(params.offset));

    const res = await postgrestGet<LeaderboardRow[]>(
      supabase,
      `series_leaderboard?${query.toString()}`,
      { countExact: true },
    );
    if (!res.ok) {
      return {
        status: 502,
        code: 'upstream_error',
        message: 'Failed to query leaderboard data.',
      };
    }

    const rows = Array.isArray(res.data) ? res.data : [];
    return {
      status: 200,
      body: {
        data: rows.map((row) => ({
          id: row.id,
          tmdb_id: Number(row.tmdb_id),
          slug: row.slug,
          title: row.title,
          network: row.network,
          network_group: row.network_group,
          genre_group: row.genre_group,
          release_years: row.release_years,
          rank: row.rank !== null && row.rank !== undefined ? Number(row.rank) : null,
          current_7d_score: Number(row.current_7d_score ?? 0),
          previous_7d_score:
            row.previous_7d_score !== null && row.previous_7d_score !== undefined
              ? Number(row.previous_7d_score)
              : null,
          delta_pct:
            row.delta_pct !== null && row.delta_pct !== undefined ? Number(row.delta_pct) : null,
        })),
        meta: {
          total: res.total ?? rows.length,
          limit: params.limit,
          offset: params.offset,
          sort: params.sort,
          filters: {
            platform: params.platform,
            genre: params.genre,
            q: params.q,
          },
          generated_at: new Date().toISOString(),
        },
      },
    };
  },
};

export const onRequest: ApiPagesHandler<ApiEnv> = (context) =>
  handlePublicApiRequest(context, leaderboardSpec);
