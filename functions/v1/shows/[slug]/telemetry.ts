import { handlePublicApiRequest, type EndpointSpec } from '../../_shared/http';
import {
  isValidSlug,
  parseIntParam,
  postgrestGet,
  utcDateOffset,
  type ApiEnv,
  type ApiPagesHandler,
} from '../../_shared/supabaseRest';

interface ShowTelemetryParams {
  slug: string;
  days: number;
}

interface ShowLeaderboardRow {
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

interface DailyScoreRow {
  recorded_date: string;
  daily_score: number;
  wiki_views: number | null;
  reddit_comments: number | null;
  reddit_upvotes: number | null;
}

interface DailyTelemetryObservation {
  recorded_date: string;
  reddit_comments: number | null;
  reddit_upvotes: number | null;
  reddit_observed: boolean;
  social_mentions: number | null;
  imdb_rating: number | null;
  imdb_votes: number | null;
  imdb_episode: string | null;
}

interface RecentTelemetryRow {
  daily_dates: string[] | null;
  daily_ranks: number[] | null;
}

interface SignalContributionRow {
  wiki_contribution: number;
  reddit_contribution: number;
  telemetry_days: number;
  wiki_observed_days: number;
  reddit_observed_days: number;
  last_wiki_date: string | null;
  last_reddit_date: string | null;
}

interface SeriesEventRow {
  event_date: string;
  kind: string;
  label: string;
  source: string | null;
}

const toNullableNumber = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value);

export const showTelemetrySpec: EndpointSpec<ShowTelemetryParams> = {
  parseParams(url, routeParams) {
    const rawSlug = Array.isArray(routeParams.slug)
      ? routeParams.slug[0] || ''
      : routeParams.slug || '';
    const slug = rawSlug.trim().toLowerCase();
    if (!slug || !isValidSlug(slug)) {
      return {
        ok: false,
        status: 400,
        code: 'invalid_slug',
        message: 'Show slug must contain lowercase letters, numbers, and hyphens only.',
      };
    }

    const days = parseIntParam(url.searchParams.get('days'), 'days', {
      defaultValue: 30,
      min: 1,
      max: 365,
    });
    if (!days.ok) return { ok: false, status: 400, message: days.message };

    return {
      ok: true,
      value: { slug, days: days.value },
      cacheKeyPath: `/v1/shows/${encodeURIComponent(slug)}/telemetry?days=${days.value}`,
    };
  },

  async fetchData({ supabase, params }) {
    const showRes = await postgrestGet<ShowLeaderboardRow[]>(
      supabase,
      `series_leaderboard?slug=eq.${encodeURIComponent(params.slug)}&select=id,tmdb_id,slug,title,network,network_group,genre_group,release_years,current_7d_score,previous_7d_score,delta_pct,rank`,
    );

    if (!showRes.ok) {
      return {
        status: 502,
        code: 'upstream_error',
        message: 'Failed to look up show record.',
      };
    }

    const show = Array.isArray(showRes.data) ? showRes.data[0] : undefined;
    if (!show) {
      return {
        status: 404,
        code: 'not_found',
        message: `Show '${params.slug}' was not found.`,
      };
    }

    const todayUtc = utcDateOffset(0);
    const idFilter = encodeURIComponent(show.id);

    const [scoresRes, rawTelemetryRes, recentRes, contribRes, eventsRes] = await Promise.all([
      postgrestGet<DailyScoreRow[]>(
        supabase,
        `series_daily_scores?series_id=eq.${idFilter}&recorded_date=lte.${todayUtc}&select=recorded_date,daily_score,wiki_views,reddit_comments,reddit_upvotes&order=recorded_date.desc&limit=${params.days}`,
      ),
      postgrestGet<DailyTelemetryObservation[]>(
        supabase,
        `series_daily_telemetry?series_id=eq.${idFilter}&recorded_date=lte.${todayUtc}&select=recorded_date,reddit_comments,reddit_upvotes,reddit_observed,social_mentions,imdb_rating,imdb_votes,imdb_episode&order=recorded_date.desc&limit=${params.days}`,
      ),
      postgrestGet<RecentTelemetryRow[]>(
        supabase,
        `series_recent_telemetry?series_id=eq.${idFilter}&select=daily_dates,daily_ranks`,
      ),
      postgrestGet<SignalContributionRow[]>(
        supabase,
        `series_signal_contributions?series_id=eq.${idFilter}&select=wiki_contribution,reddit_contribution,telemetry_days,wiki_observed_days,reddit_observed_days,last_wiki_date,last_reddit_date`,
      ),
      postgrestGet<SeriesEventRow[]>(
        supabase,
        `series_events?series_id=eq.${idFilter}&select=event_date,kind,label,source&order=event_date.asc`,
      ),
    ]);

    if (!scoresRes.ok) {
      return {
        status: 502,
        code: 'upstream_error',
        message: 'Failed to load daily telemetry scores.',
      };
    }

    const rankByDate = new Map<string, number>();
    if (recentRes.ok && Array.isArray(recentRes.data) && recentRes.data[0]) {
      const dates = recentRes.data[0].daily_dates || [];
      const ranks = recentRes.data[0].daily_ranks || [];
      dates.forEach((date, idx) => {
        const rank = Number(ranks[idx]);
        if (date && Number.isFinite(rank) && rank > 0) {
          rankByDate.set(date, rank);
        }
      });
    }

    const obsByDate = new Map<string, DailyTelemetryObservation>();
    if (rawTelemetryRes.ok && Array.isArray(rawTelemetryRes.data)) {
      for (const obs of rawTelemetryRes.data) {
        obsByDate.set(obs.recorded_date, obs);
      }
    }

    const scoreRows = [...(Array.isArray(scoresRes.data) ? scoresRes.data : [])].reverse();
    const telemetry = scoreRows.map((row) => {
      const obs = obsByDate.get(row.recorded_date);
      const redditObserved = obs ? Boolean(obs.reddit_observed) : true;
      return {
        date: row.recorded_date,
        daily_score: Number(row.daily_score ?? 0),
        rank: rankByDate.get(row.recorded_date) ?? null,
        wiki_views: toNullableNumber(row.wiki_views),
        reddit_comments: redditObserved
          ? toNullableNumber(obs ? obs.reddit_comments : row.reddit_comments)
          : null,
        reddit_upvotes: redditObserved
          ? toNullableNumber(obs ? obs.reddit_upvotes : row.reddit_upvotes)
          : null,
        reddit_observed: redditObserved,
        social_mentions: obs ? toNullableNumber(obs.social_mentions) : null,
        imdb_rating: obs ? toNullableNumber(obs.imdb_rating) : null,
        imdb_votes: obs ? toNullableNumber(obs.imdb_votes) : null,
        imdb_episode: obs?.imdb_episode ?? null,
      };
    });

    const contrib = contribRes.ok && Array.isArray(contribRes.data) ? contribRes.data[0] : null;
    const events =
      eventsRes.ok && Array.isArray(eventsRes.data)
        ? eventsRes.data.map((ev) => ({
            date: ev.event_date,
            kind: ev.kind,
            label: ev.label,
            source: ev.source ?? null,
          }))
        : [];

    return {
      status: 200,
      body: {
        data: {
          show: {
            id: show.id,
            tmdb_id: Number(show.tmdb_id),
            slug: show.slug,
            title: show.title,
            network: show.network,
            network_group: show.network_group,
            genre_group: show.genre_group,
            release_years: show.release_years,
            rank: toNullableNumber(show.rank),
            current_7d_score: Number(show.current_7d_score ?? 0),
            previous_7d_score: toNullableNumber(show.previous_7d_score),
            delta_pct: toNullableNumber(show.delta_pct),
          },
          signal_contributions_7d: contrib
            ? {
                wiki_contribution: Number(contrib.wiki_contribution ?? 0),
                reddit_contribution: Number(contrib.reddit_contribution ?? 0),
                telemetry_days: Number(contrib.telemetry_days ?? 0),
                wiki_observed_days: Number(contrib.wiki_observed_days ?? 0),
                reddit_observed_days: Number(contrib.reddit_observed_days ?? 0),
                last_wiki_date: contrib.last_wiki_date ?? null,
                last_reddit_date: contrib.last_reddit_date ?? null,
              }
            : null,
          telemetry,
          events,
        },
        meta: {
          slug: show.slug,
          days: params.days,
          count: telemetry.length,
          generated_at: new Date().toISOString(),
        },
      },
    };
  },
};

export const onRequest: ApiPagesHandler<ApiEnv> = (context) =>
  handlePublicApiRequest(context, showTelemetrySpec);
