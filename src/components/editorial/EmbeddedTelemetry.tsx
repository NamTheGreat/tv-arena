import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { SeriesItem } from '../../lib/supabase';
import { buildSparklinePoints, safeChartColor } from '../../lib/embed';
import { calculateNiceMaxScale, computeArenaStats, formatMetricNumber, sampleDailyValues } from '../../lib/svgMath';
import { sampleDailyRanks } from '../../lib/historicalRank';
import { buildComparisonPath, compareLast30Days } from '../../lib/arenaComparison';
import { WORKBENCH_PALETTE } from '../trajectoryChartTypes';
import {
  articleMatchesShow,
  formatArticleDate,
  resolveShowByRef,
  type EditorialArticleMeta,
} from '../../lib/articles';

type SparklineRange = '7D' | '30D' | '90D';

const RANGES: SparklineRange[] = ['7D', '30D', '90D'];

function TelemetryFallbackCard({
  title,
  message,
  actionHref = '/',
  actionLabel = 'View Leaderboard',
}: {
  title: string;
  message: string;
  actionHref?: string;
  actionLabel?: string;
}) {
  return (
    <aside
      aria-label={title}
      className="my-5 rounded-2xl border border-arena-border bg-arena-cream/80 p-4 sm:p-5 text-left"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-stone-600">
            {title}
          </p>
          <p className="mt-1 text-xs text-stone-600">{message}</p>
        </div>
        <Link
          to={actionHref}
          className="rounded-full border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-arena-charcoal hover:border-arena-terracotta hover:text-arena-terracotta transition-colors"
        >
          {actionLabel}
        </Link>
      </div>
    </aside>
  );
}

function DeltaBadge({ delta }: { delta: number | null | undefined }) {
  if (delta === null || delta === undefined) {
    return (
      <span className="inline-flex items-center rounded-full bg-[#FCF0EA] px-2.5 py-0.5 text-[11px] font-semibold text-arena-terracotta">
        NEW
      </span>
    );
  }
  if (Math.abs(delta) < 0.5) {
    return (
      <span className="inline-flex items-center rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] font-semibold text-stone-600">
        Steady
      </span>
    );
  }
  const positive = delta > 0;
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
        positive ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
      }`}
    >
      {positive ? '+' : ''}
      {delta.toFixed(1)}%
    </span>
  );
}

export function EditorialShowSparklineCard({
  slugOrId,
  seriesList,
  telemetryLoading = false,
}: {
  slugOrId: string;
  seriesList: SeriesItem[];
  telemetryLoading?: boolean;
}) {
  const [range, setRange] = useState<SparklineRange>('30D');
  const show = useMemo(() => resolveShowByRef(slugOrId, seriesList), [slugOrId, seriesList]);

  if (telemetryLoading && seriesList.length === 0) {
    return (
      <aside className="my-5 rounded-2xl border border-arena-border bg-[#FAF6F2] p-4 animate-pulse">
        <p className="text-xs font-medium text-arena-muted">
          Synchronizing live telemetry for {slugOrId}…
        </p>
      </aside>
    );
  }

  if (seriesList.length === 0) {
    return (
      <TelemetryFallbackCard
        title={`Show Telemetry · ${slugOrId}`}
        message="Live telemetry is unavailable because no database or snapshot data is currently loaded."
      />
    );
  }

  if (!show) {
    return (
      <TelemetryFallbackCard
        title={`Show Telemetry · ${slugOrId}`}
        message={`No active series matched "${slugOrId}" in the current TV Arena catalog.`}
      />
    );
  }

  const values = sampleDailyValues(show.daily_series || [], range);
  const points = buildSparklinePoints(values, 240, 64, 6);
  const color = safeChartColor(show.chart_color, '#A34B25');
  const score = Number(show.buzz_score ?? show.current_7d_score ?? 0);
  const peak = values.length > 0 ? Math.max(...values) : null;
  const latest = values.length > 0 ? values[values.length - 1] : null;
  const lastCoord = points ? points.split(' ').pop()?.split(',').map(Number) : null;

  return (
    <aside
      aria-label={`${show.title} live telemetry`}
      data-testid={`editorial-show-card-${show.slug}`}
      className="my-5 rounded-2xl border border-[#EAE0D5] bg-[#FAF6F2] p-4 sm:p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[11px] uppercase tracking-wider font-semibold text-stone-600">
            <span
              className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: color }}
              aria-hidden="true"
            />
            <span>{show.network}</span>
            <span aria-hidden="true">·</span>
            <span>{show.genre_group}</span>
            {show.rank ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-arena-terracotta">Rank #{show.rank}</span>
              </>
            ) : null}
          </div>
          <h3 className="mt-1 font-serif text-xl sm:text-2xl font-medium text-arena-charcoal">
            <Link to={`/show/${show.slug}`} className="hover:text-arena-terracotta transition-colors">
              {show.title}
            </Link>
          </h3>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="text-right">
            <div className="text-[10px] uppercase tracking-wider font-semibold text-stone-600">
              7-Day Index
            </div>
            <div className="font-serif text-2xl font-semibold text-arena-charcoal font-tabular">
              {score.toLocaleString()}
            </div>
          </div>
          <DeltaBadge delta={show.delta_pct} />
        </div>
      </div>

      <div className="mt-4 rounded-xl border border-[#EDE5DA] bg-white p-3 sm:p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-stone-600">
            {range} Engagement Sparkline
          </span>
          <div
            role="group"
            aria-label={`${show.title} sparkline timeframe`}
            className="inline-flex items-center rounded-full border border-[#E7DFD5] bg-[#F3EFE9] p-0.5 text-[10px] font-semibold"
          >
            {RANGES.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={range === option}
                onClick={() => setRange(option)}
                className={`rounded-full px-2.5 py-0.5 transition-colors cursor-pointer ${
                  range === option
                    ? 'bg-white text-arena-charcoal shadow-sm'
                    : 'text-stone-600 hover:text-arena-charcoal'
                }`}
              >
                {option}
              </button>
            ))}
          </div>
        </div>

        {points ? (
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <svg
              role="img"
              aria-label={`${show.title} ${range} sparkline from ${values[0]?.toLocaleString() ?? 0} to ${latest?.toLocaleString() ?? 0}`}
              viewBox="0 0 240 64"
              className="h-16 w-full sm:max-w-[260px] shrink-0"
              data-testid={`editorial-sparkline-${show.slug}`}
            >
              <line x1="6" y1="32" x2="234" y2="32" stroke="#EFEAE2" strokeDasharray="3 3" />
              <polyline
                fill="none"
                stroke={color}
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={points}
              />
              {lastCoord && Number.isFinite(lastCoord[0]) && Number.isFinite(lastCoord[1]) && (
                <circle cx={lastCoord[0]} cy={lastCoord[1]} r="3.5" fill={color} />
              )}
            </svg>
            <dl className="grid grid-cols-2 gap-3 text-xs flex-1">
              <div>
                <dt className="text-[10px] uppercase tracking-wider text-stone-600">Window Peak</dt>
                <dd className="font-semibold text-arena-charcoal font-tabular">
                  {peak !== null ? formatMetricNumber(peak) : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase tracking-wider text-stone-600">Latest Point</dt>
                <dd className="font-semibold text-arena-charcoal font-tabular">
                  {latest !== null ? formatMetricNumber(latest) : '—'}
                </dd>
              </div>
            </dl>
          </div>
        ) : (
          <p className="py-3 text-xs text-stone-500">
            Not enough daily observations yet to plot a {range} sparkline.
          </p>
        )}
      </div>

      {show.is_breakout && (
        <p className="mt-3 rounded-xl bg-amber-50 border border-amber-200/80 px-3 py-2 text-xs text-amber-900">
          Breakout alert: {show.breakout_reason || 'Elevated recent engagement above baseline.'}
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-[11px] text-stone-600">{show.release_years}</span>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={`/show/${show.slug}`}
            className="rounded-full bg-arena-terracotta px-3 py-1.5 font-semibold text-white hover:bg-arena-terracottaHover transition-colors"
          >
            Show Dossier →
          </Link>
          <Link
            to={`/charts/${show.slug}`}
            className="rounded-full border border-stone-200 bg-white px-3 py-1.5 font-semibold text-stone-700 hover:border-arena-terracotta hover:text-arena-terracotta transition-colors"
          >
            Full Chart
          </Link>
        </div>
      </div>
    </aside>
  );
}

export function EditorialTrajectoryCard({
  slugs,
  seriesList,
  telemetryLoading = false,
}: {
  slugs: string[];
  seriesList: SeriesItem[];
  telemetryLoading?: boolean;
}) {
  const [range, setRange] = useState<SparklineRange>('30D');
  const [metric, setMetric] = useState<'score' | 'rank'>('score');
  const [isolatedSlug, setIsolatedSlug] = useState<string | null>(null);

  const shows = useMemo(() => {
    const resolved: Array<SeriesItem & { assignedColor: string }> = [];
    const seen = new Set<string>();
    for (const ref of slugs.slice(0, 4)) {
      const match = resolveShowByRef(ref, seriesList);
      if (match && !seen.has(match.id)) {
        seen.add(match.id);
        resolved.push({
          ...match,
          assignedColor: WORKBENCH_PALETTE[resolved.length % WORKBENCH_PALETTE.length],
        });
      }
    }
    return resolved;
  }, [slugs, seriesList]);

  if (telemetryLoading && seriesList.length === 0) {
    return (
      <aside className="my-5 rounded-2xl border border-arena-border bg-white p-5 animate-pulse">
        <p className="text-xs font-medium text-arena-muted">
          Loading trajectory comparison for {slugs.join(', ')}…
        </p>
      </aside>
    );
  }

  if (seriesList.length === 0) {
    return (
      <TelemetryFallbackCard
        title="Embedded Trajectory Chart"
        message="Live multi-series trajectories require a connected database or snapshot payload."
        actionHref="/charts"
        actionLabel="Open Charts"
      />
    );
  }

  if (shows.length === 0) {
    return (
      <TelemetryFallbackCard
        title="Embedded Trajectory Chart"
        message={`None of the referenced shows (${slugs.join(', ')}) were found in the active catalog.`}
        actionHref="/charts"
        actionLabel="Browse Charts"
      />
    );
  }

  const sampledBySlug = new Map<string, number[]>();
  for (const show of shows) {
    const series =
      metric === 'rank'
        ? sampleDailyRanks(show.daily_ranks || [], range)
        : sampleDailyValues(show.daily_series || [], range);
    sampledBySlug.set(show.slug, series);
  }

  const allValues = [...sampledBySlug.values()].flat().filter((v) => Number.isFinite(v) && (metric === 'score' || v > 0));
  const hasPlottableSeries = [...sampledBySlug.values()].some((arr) => arr.length >= 2);
  const maxScoreScale = calculateNiceMaxScale(Math.max(...allValues, 1));
  const maxRankObserved = Math.max(...allValues, 1);
  const maxRankScale = Math.max(5, Math.ceil(maxRankObserved / 5) * 5);

  const CHART_W = 640;
  const CHART_H = 190;
  const PAD_X = 28;
  const PAD_Y = 20;

  const buildTrajectoryCoords = (values: number[]): string | null => {
    const finite = values.filter((v) => Number.isFinite(v));
    if (finite.length < 2) return null;
    const innerW = CHART_W - PAD_X * 2;
    const innerH = CHART_H - PAD_Y * 2;
    return finite
      .map((val, idx) => {
        const x = PAD_X + (idx / (finite.length - 1)) * innerW;
        let ratio = 0;
        if (metric === 'rank') {
          const clamped = val <= 0 ? maxRankScale : Math.min(maxRankScale, Math.max(1, val));
          ratio = 1 - (clamped - 1) / Math.max(1, maxRankScale - 1);
        } else {
          ratio = Math.min(1, Math.max(0, val / Math.max(1, maxScoreScale)));
        }
        const y = PAD_Y + (1 - ratio) * innerH;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  };

  return (
    <aside
      aria-label={`Trajectory comparison for ${shows.map((s) => s.title).join(', ')}`}
      data-testid="editorial-trajectory-card"
      className="my-6 rounded-2xl border border-[#EAE0D5] bg-white p-4 sm:p-6 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-stone-600">
            Embedded Trajectory Comparison
          </p>
          <h3 className="font-serif text-lg sm:text-xl text-arena-charcoal">
            {shows.map((s) => s.title).join(' vs ')}
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Trajectory metric"
            className="inline-flex items-center rounded-full border border-[#E7DFD5] bg-[#F3EFE9] p-0.5 text-[10px] font-semibold"
          >
            {(['score', 'rank'] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={metric === option}
                onClick={() => setMetric(option)}
                className={`rounded-full px-2.5 py-0.5 capitalize transition-colors cursor-pointer ${
                  metric === option ? 'bg-white text-arena-charcoal shadow-sm' : 'text-stone-600'
                }`}
              >
                {option}
              </button>
            ))}
          </div>

          <div
            role="group"
            aria-label="Trajectory timeframe"
            className="inline-flex items-center rounded-full border border-[#E7DFD5] bg-[#F3EFE9] p-0.5 text-[10px] font-semibold"
          >
            {RANGES.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={range === option}
                onClick={() => setRange(option)}
                className={`rounded-full px-2.5 py-0.5 transition-colors cursor-pointer ${
                  range === option ? 'bg-white text-arena-charcoal shadow-sm' : 'text-stone-600'
                }`}
              >
                {option}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap gap-2">
        {shows.map((show) => {
          const isIsolated = isolatedSlug === show.slug;
          return (
            <button
              key={show.slug}
              type="button"
              aria-pressed={isIsolated}
              onClick={() => setIsolatedSlug((prev) => (prev === show.slug ? null : show.slug))}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                isIsolated
                  ? 'border-arena-terracotta bg-[#FCF0EA] text-arena-charcoal font-semibold'
                  : 'border-stone-200 bg-[#FAF6F2] text-stone-700 hover:border-stone-300'
              }`}
            >
              <span
                className="w-2 h-2 rounded-full"
                style={{ backgroundColor: show.assignedColor }}
                aria-hidden="true"
              />
              <span>{show.title}</span>
              <span className="text-[11px] font-mono text-stone-600">
                {formatMetricNumber(Number(show.buzz_score || 0))}
              </span>
            </button>
          );
        })}
      </div>

      {hasPlottableSeries ? (
        <div className="rounded-xl border border-stone-100 bg-[#FFFDF9] p-2 sm:p-3">
          <svg
            role="img"
            aria-label={`${range} ${metric} trajectory for ${shows.map((s) => s.title).join(', ')}`}
            viewBox={`0 0 ${CHART_W} ${CHART_H}`}
            className="w-full h-auto"
          >
            {[0, 0.25, 0.5, 0.75, 1].map((step) => {
              const y = PAD_Y + step * (CHART_H - PAD_Y * 2);
              return (
                <line
                  key={step}
                  x1={PAD_X}
                  x2={CHART_W - PAD_X}
                  y1={y}
                  y2={y}
                  stroke="#EFEAE2"
                  strokeDasharray="3 4"
                />
              );
            })}
            {shows.map((show) => {
              const coords = buildTrajectoryCoords(sampledBySlug.get(show.slug) || []);
              if (!coords) return null;
              const dimmed = isolatedSlug !== null && isolatedSlug !== show.slug;
              return (
                <polyline
                  key={show.slug}
                  fill="none"
                  stroke={show.assignedColor}
                  strokeWidth={isolatedSlug === show.slug ? 3.5 : 2.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity={dimmed ? 0.25 : 1}
                  points={coords}
                />
              );
            })}
          </svg>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-stone-600">
            <span>
              {metric === 'rank'
                ? `Rank scale: #1 (top) to #${maxRankScale}`
                : `Scale ceiling: ${formatMetricNumber(maxScoreScale)}`}
            </span>
            <Link
              to={`/charts/${shows[0].slug}?range=${range}`}
              className="font-semibold text-arena-terracotta hover:underline"
            >
              Inspect in Full Workbench →
            </Link>
          </div>
        </div>
      ) : (
        <p className="rounded-xl bg-[#FAF6F2] p-4 text-xs text-stone-600">
          Not enough multi-day observations yet to compare trajectories over {range}.
        </p>
      )}
    </aside>
  );
}

export function EditorialArenaCard({
  leftRef,
  rightRef,
  seriesList,
  telemetryLoading = false,
}: {
  leftRef: string;
  rightRef: string;
  seriesList: SeriesItem[];
  telemetryLoading?: boolean;
}) {
  const leftShow = useMemo(() => resolveShowByRef(leftRef, seriesList), [leftRef, seriesList]);
  const rightShow = useMemo(() => resolveShowByRef(rightRef, seriesList), [rightRef, seriesList]);

  if (telemetryLoading && seriesList.length === 0) {
    return (
      <aside className="my-5 rounded-2xl border border-arena-border bg-[#FAF6F2] p-5 animate-pulse">
        <p className="text-xs font-medium text-arena-muted">
          Loading contender comparison for {leftRef} vs {rightRef}…
        </p>
      </aside>
    );
  }

  if (seriesList.length === 0) {
    return (
      <TelemetryFallbackCard
        title={`Contender Matchup · ${leftRef} vs ${rightRef}`}
        message="Live head-to-head contender stats require a connected database or snapshot payload."
        actionHref="/arena"
        actionLabel="Open Arena"
      />
    );
  }

  if (!leftShow || !rightShow) {
    return (
      <TelemetryFallbackCard
        title={`Contender Matchup · ${leftRef} vs ${rightRef}`}
        message="One or both contenders in this matchup are not currently in the active catalog."
        actionHref="/arena"
        actionLabel="Open Arena"
      />
    );
  }

  const stats = computeArenaStats(leftShow, rightShow);
  const comparison = compareLast30Days(leftShow, rightShow);
  const values = comparison.days
    .flatMap((d) => [d.left, d.right])
    .filter((v): v is number => v !== null);
  const maxValue = Math.max(...values, 1);

  return (
    <aside
      aria-label={`${leftShow.title} versus ${rightShow.title} contender card`}
      data-testid={`editorial-arena-card-${leftShow.slug}-${rightShow.slug}`}
      className="my-6 rounded-2xl border border-[#EAE0D5] bg-[#FAF6F2] p-4 sm:p-6 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-stone-600">
          Live Arena Contenders
        </span>
        <Link
          to={`/arena/${leftShow.slug}/${rightShow.slug}`}
          className="text-xs font-semibold text-arena-terracotta hover:underline"
        >
          Open Live Battle →
        </Link>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {[
          { show: leftShow, pct: stats.leftPct, accent: '#A34B25' },
          { show: rightShow, pct: stats.rightPct, accent: '#5C828C' },
        ].map(({ show, pct, accent }) => (
          <div key={show.id} className="rounded-xl border border-[#EDE5DA] bg-white p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: accent === '#5C828C' ? '#3B5C65' : accent }}>
                {show.network}
              </span>
              <DeltaBadge delta={show.delta_pct} />
            </div>
            <h3 className="mt-1 font-serif text-lg font-medium text-arena-charcoal">
              <Link to={`/show/${show.slug}`} className="hover:text-arena-terracotta transition-colors">
                {show.title}
              </Link>
            </h3>
            <div className="mt-2 flex items-baseline justify-between gap-2">
              <span className="font-serif text-2xl font-semibold text-arena-charcoal font-tabular">
                {Number(show.buzz_score || 0).toLocaleString()}
              </span>
              <span className="text-xs font-semibold text-stone-600 font-tabular">
                {pct}% share
              </span>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-3">
        <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#EAE0D5] flex">
          <div
            className="h-full bg-arena-terracotta transition-all"
            style={{ width: `${stats.leftPct}%` }}
          />
          <div
            className="h-full bg-brand-teal transition-all"
            style={{ width: `${stats.rightPct}%` }}
          />
        </div>
        <p className="mt-2 text-xs text-stone-600">
          <strong className="text-arena-charcoal">{stats.winner.title}</strong> leads by{' '}
          <span className="font-tabular font-semibold">{formatMetricNumber(stats.diff)}</span>{' '}
          ({stats.diffPct}% over {stats.leftLeads ? rightShow.title : leftShow.title}).
        </p>
      </div>

      {comparison.comparableDays > 0 && (
        <div className="mt-3 rounded-xl border border-[#EDE5DA] bg-white p-3">
          <svg
            role="img"
            aria-label={`30-day head-to-head comparison: ${leftShow.title} led ${comparison.leftLeads} days, ${rightShow.title} led ${comparison.rightLeads} days`}
            viewBox="0 0 800 110"
            className="h-20 w-full"
            preserveAspectRatio="none"
          >
            {[15, 52.5, 90].map((y) => (
              <line key={y} x1="20" x2="780" y1={y} y2={y} stroke="#eae0d5" strokeDasharray="3 4" />
            ))}
            <path d={buildComparisonPath(comparison.days, 'left', maxValue)} fill="none" stroke="#A34B25" strokeWidth="2.5" />
            <path d={buildComparisonPath(comparison.days, 'right', maxValue)} fill="none" stroke="#5C828C" strokeWidth="2.5" />
          </svg>
          <div className="mt-1 flex flex-wrap justify-between gap-2 text-[11px] text-stone-600">
            <span>{leftShow.title}: {comparison.leftLeads}d led</span>
            <span>{rightShow.title}: {comparison.rightLeads}d led</span>
          </div>
        </div>
      )}
    </aside>
  );
}

/** Optional reverse-discovery card on ShowDetailView; hides quietly if manifest is unavailable. */
export function RelatedArticlesCard({ show }: { show: Pick<SeriesItem, 'id' | 'slug' | 'title'> }) {
  const [articles, setArticles] = useState<EditorialArticleMeta[]>([]);

  useEffect(() => {
    let active = true;
    fetch('/articles.json')
      .then((res) => (res.ok ? res.json() : null))
      .then((payload) => {
        if (!active || !payload || !Array.isArray(payload.articles)) return;
        const matched = (payload.articles as EditorialArticleMeta[]).filter((article) =>
          articleMatchesShow(article, show)
        );
        setArticles(matched.slice(0, 3));
      })
      .catch(() => {
        // Manifest optional during unit tests or unbuilt dev environments
      });
    return () => {
      active = false;
    };
  }, [show.id, show.slug]);

  if (articles.length === 0) return null;

  return (
    <section className="mb-6" aria-label="Related editorial analysis">
      <h2 className="mb-2 text-xs font-semibold text-stone-700">Related Editorial</h2>
      <ul className="space-y-2">
        {articles.map((article) => (
          <li key={article.slug}>
            <Link
              to={`/articles/${article.slug}`}
              className="block rounded-xl border border-stone-200 px-3.5 py-2.5 hover:border-arena-terracotta transition-colors"
            >
              <span className="block text-sm font-medium text-arena-charcoal">{article.title}</span>
              <span className="mt-0.5 block text-[11px] text-stone-500">
                {article.author} · {formatArticleDate(article.publishedAt)} · {article.readingTimeMinutes} min read
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
