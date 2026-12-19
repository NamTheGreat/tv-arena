import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { isSupabaseConfigured, SeriesItem } from '../lib/supabase';
import {
  buildBreakoutAlerts,
  buildWatchedShowUpdates,
  computeTasteProfile,
  fetchForYouRecommendations,
  ForYouRecommendationRow,
  getForYouUnlockProgress,
  hydrateRecommendations,
  MIN_WATCHLIST_FOR_RECOMMENDATIONS,
} from '../lib/recommendations';

export interface ForYouViewProps {
  seriesList: SeriesItem[];
  watchlistIds: string[];
  pendingWatchlistIds: string[];
  watchlistLoading: boolean;
  watchlistError: string | null;
  onToggleWatchlist: (seriesId: string) => void;
  onOpenAuth: () => void;
}

function TrendBadge({ deltaPct }: { deltaPct: number | null | undefined }) {
  if (deltaPct === null || deltaPct === undefined) {
    return <span className="text-[11px] font-semibold text-arena-terracotta">NEW</span>;
  }
  if (Math.abs(deltaPct) < 0.5) {
    return <span className="text-[11px] font-medium text-stone-600">Steady</span>;
  }
  const isUp = deltaPct > 0;
  return (
    <span className={`text-[11px] font-semibold ${isUp ? 'text-emerald-800' : 'text-rose-700'}`}>
      {isUp ? '▲' : '▼'} {Math.abs(deltaPct).toFixed(1)}%
    </span>
  );
}

function WatchlistStarButton({
  title,
  isSaved,
  isPending,
  onClick,
}: {
  title: string;
  isSaved: boolean;
  isPending: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={`${isSaved ? 'Remove' : 'Add'} ${title} ${isSaved ? 'from' : 'to'} watchlist`}
      aria-pressed={isSaved}
      disabled={isPending}
      onClick={onClick}
      className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition-colors disabled:opacity-50 ${
        isSaved
          ? 'border-arena-terracotta/40 bg-arena-terracotta/10 text-arena-terracotta hover:bg-arena-terracotta/15'
          : 'border-stone-200 bg-white text-stone-700 hover:border-arena-terracotta hover:text-arena-terracotta'
      }`}
    >
      <svg
        className="w-3.5 h-3.5"
        viewBox="0 0 24 24"
        fill={isSaved ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.8"
        aria-hidden="true"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="m12 3 2.7 5.47 6.03.88-4.36 4.25 1.03 6.01L12 16.77l-5.4 2.84 1.03-6.01L3.27 9.35l6.03-.88L12 3Z"
        />
      </svg>
      <span>{isSaved ? 'Starred' : 'Star'}</span>
    </button>
  );
}

export function ForYouView({
  seriesList,
  watchlistIds,
  pendingWatchlistIds,
  watchlistLoading,
  watchlistError,
  onToggleWatchlist,
  onOpenAuth,
}: ForYouViewProps) {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [rpcRows, setRpcRows] = useState<ForYouRecommendationRow[]>([]);
  const [recsLoading, setRecsLoading] = useState(false);
  const [recsError, setRecsError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    document.title = 'For You | TV Arena';
  }, []);

  const progress = getForYouUnlockProgress(watchlistIds.length);
  const watchlistKey = useMemo(() => [...watchlistIds].sort().join(','), [watchlistIds]);

  useEffect(() => {
    let active = true;

    if (!user?.id || watchlistLoading || watchlistError || !progress.unlocked) {
      setRpcRows([]);
      setRecsLoading(false);
      setRecsError(null);
      return () => {
        active = false;
      };
    }

    if (!isSupabaseConfigured) {
      setRpcRows([]);
      setRecsLoading(false);
      setRecsError('Personalized recommendations require a live database connection.');
      return () => {
        active = false;
      };
    }

    setRecsLoading(true);
    setRecsError(null);

    void (async () => {
      try {
        const rows = await fetchForYouRecommendations(12);
        if (!active) return;
        setRpcRows(rows);
      } catch (err) {
        if (!active) return;
        setRecsError(
          err instanceof Error ? err.message : 'Could not load personalized recommendations.',
        );
      } finally {
        if (active) setRecsLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [user?.id, watchlistLoading, watchlistError, progress.unlocked, watchlistKey, reloadToken]);

  const handleRetry = useCallback(() => {
    setReloadToken((n) => n + 1);
  }, []);

  const tasteProfile = useMemo(
    () => computeTasteProfile(seriesList, watchlistIds),
    [seriesList, watchlistIds],
  );
  const watchedUpdates = useMemo(
    () => buildWatchedShowUpdates(seriesList, watchlistIds),
    [seriesList, watchlistIds],
  );
  const recommendations = useMemo(
    () => hydrateRecommendations(rpcRows, seriesList, watchlistIds),
    [rpcRows, seriesList, watchlistIds],
  );
  const breakoutAlerts = useMemo(
    () => buildBreakoutAlerts(seriesList, watchlistIds, recommendations),
    [seriesList, watchlistIds, recommendations],
  );

  const quickStarCandidates = useMemo(() => {
    const watchSet = new Set(watchlistIds);
    return [...seriesList]
      .filter((s) => !watchSet.has(s.id) && Number(s.current_7d_score ?? s.buzz_score ?? 0) > 0)
      .sort(
        (a, b) =>
          Number(b.current_7d_score ?? b.buzz_score ?? 0) -
            Number(a.current_7d_score ?? a.buzz_score ?? 0) || a.title.localeCompare(b.title),
      )
      .slice(0, 6);
  }, [seriesList, watchlistIds]);

  const primaryCompareTarget = watchedUpdates[0]?.series.slug;

  if (!user) {
    return (
      <main className="w-full max-w-4xl rounded-[28px] sm:rounded-[32px] bg-white/90 p-6 sm:p-10 text-center shadow-card border border-[#EFEAE2]/90">
        <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-arena-terracotta">
          Personalized Discovery
        </p>
        <h1 className="mt-2 font-serif text-3xl text-arena-charcoal">For You</h1>
        <p className="mx-auto mt-3 max-w-xl text-sm text-stone-700">
          Sign in and star at least {MIN_WATCHLIST_FOR_RECOMMENDATIONS} shows to unlock personalized
          recommendations, watched show updates, and breakout alerts tailored to your taste.
        </p>
        <p className="mt-2 text-xs text-stone-600">
          Your watchlist remains private to your account; cross-user recommendations only use
          aggregated show co-occurrence.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onOpenAuth}
            className="rounded-full bg-arena-terracotta px-5 py-2.5 text-sm font-semibold text-white hover:bg-arena-terracottaHover transition-colors"
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => navigate('/')}
            className="rounded-full border border-stone-200 bg-white px-5 py-2.5 text-sm font-semibold text-arena-charcoal hover:bg-stone-50 transition-colors"
          >
            Explore Leaderboard
          </button>
        </div>
      </main>
    );
  }

  if (watchlistError) {
    return (
      <main className="w-full max-w-4xl rounded-[28px] sm:rounded-[32px] bg-white/90 p-6 sm:p-10 shadow-card border border-[#EFEAE2]/90 space-y-4">
        <h1 className="font-serif text-3xl text-arena-charcoal">For You</h1>
        <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          {watchlistError}
        </p>
      </main>
    );
  }

  if (watchlistLoading) {
    return (
      <main className="w-full max-w-4xl rounded-[28px] sm:rounded-[32px] bg-white/90 p-6 sm:p-10 shadow-card border border-[#EFEAE2]/90">
        <h1 className="font-serif text-3xl text-arena-charcoal">For You</h1>
        <p role="status" className="mt-3 text-sm text-stone-600">
          Loading your watchlist and taste profile…
        </p>
      </main>
    );
  }

  if (!progress.unlocked) {
    return (
      <main className="w-full max-w-4xl space-y-6">
        <section
          aria-labelledby="for-you-onboarding"
          className="rounded-[28px] sm:rounded-[32px] bg-white/90 p-6 sm:p-10 shadow-card border border-[#EFEAE2]/90"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-arena-terracotta">
                Personalization Setup
              </p>
              <h1 id="for-you-onboarding" className="mt-1 font-serif text-3xl text-arena-charcoal">
                For You
              </h1>
            </div>
            <span className="rounded-full bg-stone-100 px-3 py-1 text-xs font-semibold text-stone-700">
              {progress.current} of {progress.required} starred
            </span>
          </div>

          <p className="mt-3 text-sm text-stone-700">
            {progress.current === 0
              ? `Star at least ${progress.required} shows to unlock personalized recommendations, watched show updates, and breakout alerts.`
              : `Star ${progress.remaining} more show${progress.remaining === 1 ? '' : 's'} to unlock personalized recommendations.`}
          </p>

          <div
            role="progressbar"
            aria-label="Watchlist unlock progress"
            aria-valuenow={progress.current}
            aria-valuemin={0}
            aria-valuemax={progress.required}
            className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-stone-100"
          >
            <div
              className="h-full rounded-full bg-arena-terracotta transition-all duration-300"
              style={{ width: `${Math.min(100, (progress.current / progress.required) * 100)}%` }}
            />
          </div>

          {watchedUpdates.length > 0 && (
            <div className="mt-6">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-stone-600">
                Your starred shows ({watchedUpdates.length}/{progress.required})
              </h2>
              <ul className="mt-2 divide-y divide-stone-100 rounded-2xl border border-stone-200 bg-white px-4">
                {watchedUpdates.map((item) => (
                  <li key={item.series.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <Link
                        to={`/show/${item.series.slug}`}
                        className="block truncate text-sm font-semibold text-arena-charcoal hover:text-arena-terracotta"
                      >
                        {item.series.title}
                      </Link>
                      <span className="text-xs text-stone-600">
                        {item.series.network} · {item.series.genre_group}
                      </span>
                    </div>
                    <WatchlistStarButton
                      title={item.series.title}
                      isSaved
                      isPending={pendingWatchlistIds.includes(item.series.id)}
                      onClick={() => onToggleWatchlist(item.series.id)}
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="mt-6">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-stone-600">
                Quick-star trending shows
              </h2>
              <Link to="/" className="text-xs font-semibold text-arena-terracotta underline">
                Browse full leaderboard
              </Link>
            </div>
            {quickStarCandidates.length > 0 ? (
              <ul className="mt-3 grid gap-3 sm:grid-cols-2">
                {quickStarCandidates.map((show) => (
                  <li
                    key={show.id}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white p-3.5"
                  >
                    <div className="min-w-0">
                      <Link
                        to={`/show/${show.slug}`}
                        className="block truncate text-sm font-semibold text-arena-charcoal hover:text-arena-terracotta"
                      >
                        {show.title}
                      </Link>
                      <p className="truncate text-xs text-stone-600">
                        {show.network} · {show.genre_group}
                      </p>
                    </div>
                    <WatchlistStarButton
                      title={show.title}
                      isSaved={false}
                      isPending={pendingWatchlistIds.includes(show.id)}
                      onClick={() => onToggleWatchlist(show.id)}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-xs text-stone-600">
                Visit the leaderboard to star shows matching your taste.
              </p>
            )}
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="w-full max-w-4xl space-y-6">
      {/* Header & Taste Profile */}
      <header className="rounded-[28px] sm:rounded-[32px] bg-white/90 p-5 sm:p-8 shadow-card border border-[#EFEAE2]/90">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-arena-terracotta">
              Personalized Feed · {watchedUpdates.length} Tracked Shows
            </p>
            <h1 className="mt-1 font-serif text-3xl text-arena-charcoal">For You</h1>
            <p className="mt-1 text-sm text-stone-600">
              Watchlist updates, breakout alerts, and discovery picks tailored to your starred shows.
            </p>
          </div>
          <Link
            to="/watchlist"
            className="rounded-full border border-stone-200 bg-white px-4 py-1.5 text-xs font-semibold text-arena-charcoal hover:bg-stone-50 transition-colors"
          >
            Manage Watchlist
          </Link>
        </div>

        {(tasteProfile.topGenres.length > 0 || tasteProfile.topNetworks.length > 0) && (
          <div className="mt-4 flex flex-wrap gap-2 text-xs">
            {tasteProfile.topGenres.slice(0, 3).map((g) => (
              <span
                key={`genre-${g.name}`}
                className="rounded-full bg-[#FBF7F0] border border-[#EFE8DD] px-3 py-1 font-medium text-stone-700"
              >
                Genre: {g.name} ({Math.round(g.share * 100)}%)
              </span>
            ))}
            {tasteProfile.topNetworks.slice(0, 2).map((n) => (
              <span
                key={`net-${n.name}`}
                className="rounded-full bg-stone-100 px-3 py-1 font-medium text-stone-700"
              >
                Platform: {n.name}
              </span>
            ))}
          </div>
        )}
      </header>

      {/* Breakout Alerts */}
      <section
        aria-labelledby="for-you-breakouts"
        className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 sm:p-6"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 id="for-you-breakouts" className="font-serif text-xl text-arena-charcoal">
            Breakout Alerts
          </h2>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-900">
            Last 7 Days
          </span>
        </div>
        {breakoutAlerts.length > 0 ? (
          <ul className="space-y-2.5">
            {breakoutAlerts.map((alert) => (
              <li
                key={alert.series.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200/80 bg-white/90 px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to={`/show/${alert.series.slug}`}
                      className="font-semibold text-sm text-arena-charcoal hover:text-arena-terracotta"
                    >
                      {alert.series.title}
                    </Link>
                    <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-900">
                      {alert.badgeLabel}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-stone-700">{alert.reason}</p>
                </div>
                {!alert.isWatchlisted && (
                  <WatchlistStarButton
                    title={alert.series.title}
                    isSaved={false}
                    isPending={pendingWatchlistIds.includes(alert.series.id)}
                    onClick={() => onToggleWatchlist(alert.series.id)}
                  />
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-stone-700">
            No active breakout surges across your watchlist or taste profile in the last 7 days.
          </p>
        )}
      </section>

      {/* Watched Show Updates */}
      <section
        aria-labelledby="for-you-watched"
        className="rounded-2xl border border-stone-200 bg-white p-4 sm:p-6"
      >
        <h2 id="for-you-watched" className="mb-3 font-serif text-xl text-arena-charcoal">
          Watched Show Updates
        </h2>
        {watchedUpdates.length > 0 ? (
          <ul className="divide-y divide-stone-100">
            {watchedUpdates.map((item) => {
              const firstSlug = watchedUpdates[0]?.series.slug;
              const secondSlug = watchedUpdates[1]?.series.slug;
              const rivalSlug = firstSlug && firstSlug !== item.series.slug ? firstSlug : secondSlug !== item.series.slug ? secondSlug : undefined;
              return (
                <li
                  key={item.series.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#EFEAE1] text-xs font-semibold text-stone-700">
                      {item.rank ? `#${item.rank}` : '—'}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={`/show/${item.series.slug}`}
                          className="truncate text-sm font-semibold text-arena-charcoal hover:text-arena-terracotta"
                        >
                          {item.series.title}
                        </Link>
                        {item.isBreakout && (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                            Breakout
                          </span>
                        )}
                        {item.latestEvent && (
                          <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-medium text-stone-700">
                            {item.latestEvent.label} · {item.latestEvent.event_date}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-stone-600">
                        {item.series.network} · {item.series.genre_group}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <div className="text-right font-tabular">
                      <div className="text-sm font-semibold text-arena-charcoal">
                        {item.buzzScore.toLocaleString()}
                      </div>
                      <TrendBadge deltaPct={item.deltaPct} />
                    </div>
                    {rivalSlug && (
                      <Link
                        to={`/arena/${item.series.slug}/${rivalSlug}`}
                        className="rounded-full border border-stone-200 px-3 py-1 text-[11px] font-semibold text-stone-700 hover:bg-stone-50"
                      >
                        Compare
                      </Link>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-xs text-stone-600">
            Your watchlisted shows will appear here once catalog metrics finish loading.
          </p>
        )}
      </section>

      {/* Recommended For You */}
      <section
        aria-labelledby="for-you-recommendations"
        className="rounded-2xl border border-stone-200 bg-white p-4 sm:p-6"
      >
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="for-you-recommendations" className="font-serif text-xl text-arena-charcoal">
            Recommended For You
          </h2>
          <span className="text-xs text-stone-600">
            Ranked by co-watchlists, genre/platform affinity, trajectory &amp; breakouts
          </span>
        </div>

        {recsLoading && (
          <p role="status" className="py-6 text-sm text-stone-600">
            Computing personalized recommendations…
          </p>
        )}

        {!recsLoading && recsError && (
          <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 flex flex-wrap items-center justify-between gap-3">
            <span>{recsError}</span>
            <button
              type="button"
              onClick={handleRetry}
              className="rounded-full bg-white border border-rose-300 px-3 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-100"
            >
              Retry
            </button>
          </div>
        )}

        {!recsLoading && !recsError && recommendations.length === 0 && (
          <p className="py-4 text-sm text-stone-600">
            No new eligible recommendations right now—check back after the next telemetry sync or star more shows on the leaderboard.
          </p>
        )}

        {!recsLoading && !recsError && recommendations.length > 0 && (
          <ul className="space-y-3">
            {recommendations.map((rec) => {
              const compareAnchor = rec.similarToSeries?.slug ?? primaryCompareTarget;
              const matchPct = Math.round(rec.totalScore * 100);
              const score7d = Number(rec.series.current_7d_score ?? rec.series.buzz_score ?? 0);

              return (
                <li
                  key={rec.series.id}
                  className="rounded-2xl border border-[#EFE8DD] bg-[#FBF8F2]/60 p-4 transition-colors hover:bg-[#FBF8F2]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={`/show/${rec.series.slug}`}
                          className="font-serif text-lg font-medium text-arena-charcoal hover:text-arena-terracotta"
                        >
                          {rec.series.title}
                        </Link>
                        <span className="rounded-full bg-arena-terracotta/10 px-2.5 py-0.5 text-[11px] font-semibold text-arena-terracotta">
                          {matchPct}% match
                        </span>
                        {rec.series.is_breakout && (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                            Breakout
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-stone-600">
                        {rec.series.network} · {rec.series.genre_group}
                        {rec.series.rank ? ` · Rank #${rec.series.rank}` : ''}
                      </p>
                      <p className="mt-2 text-xs font-medium text-stone-800">{rec.reasonLabel}</p>
                      <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] font-semibold text-stone-600">
                        {rec.collaborativeScore > 0 && (
                          <span className="rounded-full bg-white border border-stone-200 px-2 py-0.5">
                            Co-watchlist
                          </span>
                        )}
                        {rec.affinityScore > 0 && (
                          <span className="rounded-full bg-white border border-stone-200 px-2 py-0.5">
                            Taste match
                          </span>
                        )}
                        {rec.trajectoryScore > 0 && (
                          <span className="rounded-full bg-white border border-stone-200 px-2 py-0.5">
                            Trajectory
                          </span>
                        )}
                        {rec.breakoutScore > 0 && (
                          <span className="rounded-full bg-white border border-stone-200 px-2 py-0.5">
                            Momentum
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-2 shrink-0">
                      <div className="text-right font-tabular">
                        <div className="font-serif text-lg font-medium text-arena-charcoal">
                          {score7d.toLocaleString()}
                        </div>
                        <TrendBadge deltaPct={rec.series.delta_pct} />
                      </div>
                      <div className="flex items-center gap-2">
                        {compareAnchor && compareAnchor !== rec.series.slug && (
                          <Link
                            to={`/arena/${rec.series.slug}/${compareAnchor}`}
                            className="rounded-full border border-stone-200 bg-white px-3 py-1 text-xs font-semibold text-stone-700 hover:bg-stone-50"
                          >
                            Compare
                          </Link>
                        )}
                        <WatchlistStarButton
                          title={rec.series.title}
                          isSaved={false}
                          isPending={pendingWatchlistIds.includes(rec.series.id)}
                          onClick={() => onToggleWatchlist(rec.series.id)}
                        />
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </main>
  );
}
