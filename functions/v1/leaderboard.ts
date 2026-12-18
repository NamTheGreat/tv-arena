import { handlePublicApiRequest, type EndpointSpec } from './_shared/http';
import {
  LEADERBOARD_ROW_SELECT,
  parsePaginationParams,
  postgrestGet,
  sanitizeIlikeLiteral,
  sanitizePostgrestSearch,
  serializeLeaderboardRow,
  type ApiEnv,
  type ApiPagesHandler,
  type LeaderboardRow,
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

export const leaderboardSpec: EndpointSpec<LeaderboardParams> = {
  parseParams(url) {
    const rawPlatformParam = url.searchParams.get('platform')?.trim() || null;
    const rawGenreParam = url.searchParams.get('genre')?.trim() || null;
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

    const pagination = parsePaginationParams(url);
    if (!pagination.ok) return { ok: false, status: 400, message: pagination.message };

    if (rawPlatformParam && rawPlatformParam.length > 64) {
      return { ok: false, status: 400, message: "Query parameter 'platform' is too long." };
    }
    if (rawGenreParam && rawGenreParam.length > 64) {
      return { ok: false, status: 400, message: "Query parameter 'genre' is too long." };
    }

    const platform = rawPlatformParam ? sanitizeIlikeLiteral(rawPlatformParam) : null;
    if (rawPlatformParam && !platform) {
      return {
        ok: false,
        status: 400,
        code: 'bad_request',
        message: "Query parameter 'platform' must contain non-wildcard characters.",
      };
    }

    const genre = rawGenreParam ? sanitizeIlikeLiteral(rawGenreParam) : null;
    if (rawGenreParam && !genre) {
      return {
        ok: false,
        status: 400,
        code: 'bad_request',
        message: "Query parameter 'genre' must contain non-wildcard characters.",
      };
    }

    const q = rawSearch.length > 0 ? rawSearch : null;
    const canonical = new URLSearchParams();
    if (platform) canonical.set('platform', platform.toLowerCase());
    if (genre) canonical.set('genre', genre.toLowerCase());
    if (q) canonical.set('q', q.toLowerCase());
    canonical.set('sort', rawSort);
    canonical.set('limit', String(pagination.limit));
    canonical.set('offset', String(pagination.offset));

    return {
      ok: true,
      value: {
        platform,
        genre,
        q,
        sort: rawSort as LeaderboardSort,
        limit: pagination.limit,
        offset: pagination.offset,
      },
      cacheKeyPath: `/v1/leaderboard?${canonical.toString()}`,
    };
  },

  async fetchData({ supabase, params }) {
    const query = new URLSearchParams();
    query.set('select', LEADERBOARD_ROW_SELECT);

    if (params.platform) {
      query.set('network_group', `ilike.${params.platform}`);
    }
    if (params.genre) {
      query.set('genre_group', `ilike.${params.genre}`);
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
        data: rows.map(serializeLeaderboardRow),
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
