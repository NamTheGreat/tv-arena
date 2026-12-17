import { handlePublicApiRequest, type EndpointSpec } from './_shared/http';
import {
  isValidSlug,
  parseIntParam,
  postgrestGet,
  utcDateOffset,
  type ApiEnv,
  type ApiPagesHandler,
} from './_shared/supabaseRest';

interface BreakoutsParams {
  days: number;
  signal: string | null;
  slug: string | null;
  limit: number;
  offset: number;
}

interface BreakoutSeriesMeta {
  slug: string;
  title: string;
  network: string;
  network_group: string;
  genre_group: string;
}

interface BreakoutRow {
  series_id: string;
  detected_date: string;
  signal: string;
  value: number;
  baseline_mean: number;
  baseline_std: number;
  pct_over_baseline: number;
  reason: string;
  series?: BreakoutSeriesMeta | BreakoutSeriesMeta[] | null;
}

const SIGNAL_PATTERN = /^[a-z0-9_-]{1,32}$/i;

export const breakoutsSpec: EndpointSpec<BreakoutsParams> = {
  parseParams(url) {
    const days = parseIntParam(url.searchParams.get('days'), 'days', {
      defaultValue: 7,
      min: 1,
      max: 90,
    });
    if (!days.ok) return { ok: false, status: 400, message: days.message };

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

    const rawSignal = url.searchParams.get('signal')?.trim() || '';
    let signal: string | null = null;
    if (rawSignal) {
      if (!SIGNAL_PATTERN.test(rawSignal)) {
        return {
          ok: false,
          status: 400,
          message: "Query parameter 'signal' must be alphanumeric (e.g., wiki, reddit).",
        };
      }
      signal = rawSignal.toLowerCase();
    }

    const rawSlug = url.searchParams.get('slug')?.trim().toLowerCase() || '';
    let slug: string | null = null;
    if (rawSlug) {
      if (!isValidSlug(rawSlug)) {
        return {
          ok: false,
          status: 400,
          message: "Query parameter 'slug' must contain lowercase letters, numbers, and hyphens only.",
        };
      }
      slug = rawSlug;
    }

    const canonical = new URLSearchParams();
    canonical.set('days', String(days.value));
    if (signal) canonical.set('signal', signal);
    if (slug) canonical.set('slug', slug);
    canonical.set('limit', String(limit.value));
    canonical.set('offset', String(offset.value));

    return {
      ok: true,
      value: {
        days: days.value,
        signal,
        slug,
        limit: limit.value,
        offset: offset.value,
      },
      cacheKeyPath: `/v1/breakouts?${canonical.toString()}`,
    };
  },

  async fetchData({ supabase, params }) {
    const sinceDate = utcDateOffset(params.days - 1);
    const todayDate = utcDateOffset(0);

    const query = new URLSearchParams();
    query.set(
      'select',
      'series_id,detected_date,signal,value,baseline_mean,baseline_std,pct_over_baseline,reason,series!inner(slug,title,network,network_group,genre_group)',
    );
    query.append('detected_date', `gte.${sinceDate}`);
    query.append('detected_date', `lte.${todayDate}`);
    if (params.signal) query.set('signal', `eq.${params.signal}`);
    if (params.slug) query.set('series.slug', `eq.${params.slug}`);
    query.set('order', 'detected_date.desc,pct_over_baseline.desc,series_id.asc');
    query.set('limit', String(params.limit));
    query.set('offset', String(params.offset));

    const res = await postgrestGet<BreakoutRow[]>(
      supabase,
      `series_breakouts?${query.toString()}`,
      { countExact: true },
    );

    if (!res.ok) {
      return {
        status: 502,
        code: 'upstream_error',
        message: 'Failed to query breakout anomalies.',
      };
    }

    const rows = Array.isArray(res.data) ? res.data : [];
    const data = rows.map((row) => {
      const meta = Array.isArray(row.series) ? row.series[0] : row.series;
      return {
        series_id: row.series_id,
        slug: meta?.slug ?? '',
        title: meta?.title ?? '',
        network: meta?.network ?? '',
        network_group: meta?.network_group ?? '',
        genre_group: meta?.genre_group ?? '',
        detected_date: row.detected_date,
        signal: row.signal,
        value: Number(row.value ?? 0),
        baseline_mean: Number(row.baseline_mean ?? 0),
        baseline_std: Number(row.baseline_std ?? 0),
        pct_over_baseline: Number(row.pct_over_baseline ?? 0),
        reason: row.reason,
      };
    });

    return {
      status: 200,
      body: {
        data,
        meta: {
          total: res.total ?? data.length,
          days: params.days,
          limit: params.limit,
          offset: params.offset,
          filters: {
            signal: params.signal,
            slug: params.slug,
          },
          generated_at: new Date().toISOString(),
        },
      },
    };
  },
};

export const onRequest: ApiPagesHandler<ApiEnv> = (context) =>
  handlePublicApiRequest(context, breakoutsSpec);
