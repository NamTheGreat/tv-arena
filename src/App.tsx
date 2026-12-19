import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Routes,
  Route,
  Navigate,
  useNavigate,
  useLocation,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { isSupabaseConfigured, SeriesItem, supabase } from './lib/supabase';
import { useAuth } from './lib/auth';
import { ArenaStats, computeArenaStats } from './lib/svgMath';
import type { ChartRange } from './components/trajectoryChartTypes';
import type { AuthModalMode } from './components/AuthModal';
import { UserProfileDropdown } from './components/UserProfileDropdown';
import { LeaderboardTable } from './components/LeaderboardTable';
import { leaderboardScore } from './lib/derivedScore';
import { isEmbedPath } from './lib/embed';
import { orderTelemetryPages, readLeaderboardQuery } from './lib/leaderboard';
import { fetchArenaSnapshot } from './lib/snapshot';
import { deriveHistoricalRanks } from './lib/historicalRank';
import { useWatchlist } from './lib/useWatchlist';
import { useOnlineStatus } from './lib/useOnlineStatus';
import { OfflineBanner } from './components/OfflineBanner';
import { useEscapeKey } from './lib/useEscapeKey';

const titleCollator = new Intl.Collator();

// Rare routes and closed modals code-split with React.lazy
const ArenaContenders = React.lazy(() =>
  import('./components/ArenaContenders').then((m) => ({ default: m.ArenaContenders }))
);
const TrajectoryChart = React.lazy(() =>
  import('./components/TrajectoryChart').then((m) => ({ default: m.TrajectoryChart }))
);
const TriviaGame = React.lazy(() =>
  import('./components/TriviaGame').then((m) => ({ default: m.TriviaGame }))
);
const ShowDetailView = React.lazy(() =>
  import('./components/ShowDetailView').then((m) => ({ default: m.ShowDetailView }))
);
const EmbedLeaderboard = React.lazy(() =>
  import('./components/EmbedLeaderboard').then((m) => ({ default: m.EmbedLeaderboard }))
);
const MoversView = React.lazy(() =>
  import('./components/MoversView').then((m) => ({ default: m.MoversView }))
);
const FriendsView = React.lazy(() =>
  import('./components/FriendsView').then((m) => ({ default: m.FriendsView }))
);
const HallOfFameView = React.lazy(() =>
  import('./components/HallOfFameView').then((m) => ({ default: m.HallOfFameView }))
);
const InsightsView = React.lazy(() =>
  import('./components/InsightsView').then((m) => ({ default: m.InsightsView }))
);
const DailyHistoryView = React.lazy(() =>
  import('./components/DailyHistoryView').then((m) => ({ default: m.DailyHistoryView }))
);
const ArticlesIndexView = React.lazy(() =>
  import('./components/ArticlesIndexView').then((m) => ({ default: m.ArticlesIndexView }))
);
const ArticleDetailView = React.lazy(() =>
  import('./components/ArticleDetailView').then((m) => ({ default: m.ArticleDetailView }))
);
const ForYouView = React.lazy(() =>
  import('./components/ForYouView').then((m) => ({ default: m.ForYouView }))
);
const DeveloperPortalView = React.lazy(() =>
  import('./components/DeveloperPortalView').then((m) => ({ default: m.DeveloperPortalView }))
);
const DailySharePage = React.lazy(() =>
  import('./components/DailySharePage').then((m) => ({ default: m.DailySharePage }))
);
const DatabaseStatusCard = React.lazy(() =>
  import('./components/DatabaseStatusCard').then((m) => ({ default: m.DatabaseStatusCard }))
);
const AuthModal = React.lazy(() =>
  import('./components/AuthModal').then((m) => ({ default: m.AuthModal }))
);
const MethodologyModal = React.lazy(() =>
  import('./components/MethodologyModal').then((m) => ({ default: m.MethodologyModal }))
);
const LearnToPlayModal = React.lazy(() =>
  import('./components/LearnToPlayModal').then((m) => ({ default: m.LearnToPlayModal }))
);
const NotFoundView = React.lazy(() =>
  import('./components/NotFoundView').then((m) => ({ default: m.NotFoundView }))
);

type TabKey = 'leaderboard' | 'for-you' | 'arena' | 'charts' | 'guess' | 'movers' | 'watchlist' | 'history' | 'friends' | 'records' | 'insights' | 'articles' | 'developers';

function EditorialSlugRedirect() {
  const { slug } = useParams<{ slug: string }>();
  return <Navigate to={slug ? `/articles/${slug}` : '/articles'} replace />;
}

function isDevelopersPath(pathname: string): boolean {
  return (
    pathname.startsWith('/developers') ||
    pathname === '/developer' ||
    pathname === '/api-docs'
  );
}

function RouteLoadingFallback() {
  return (
    <div className="w-full max-w-4xl mx-auto py-16 flex flex-col items-center justify-center">
      <div className="w-9 h-9 rounded-full border-2 border-arena-border border-t-arena-terracotta animate-spin mb-3" />
      <span className="text-[11px] uppercase tracking-widest font-semibold text-arena-muted">
        Loading Arena Stage...
      </span>
    </div>
  );
}

// Wrapper for Leaderboard Route (/)
function LeaderboardRouteWrapper({
  seriesList,
  platformFilter,
  genreFilter,
  availablePlatforms,
  availableGenres,
  setPlatformFilter,
  setGenreFilter,
  watchlistIds,
  pendingWatchlistIds,
  onToggleWatchlist,
  watchlistOnly = false,
  watchlistLoading,
  watchlistError,
}: {
  seriesList: SeriesItem[];
  platformFilter: string;
  genreFilter: string;
  availablePlatforms: string[];
  availableGenres: string[];
  setPlatformFilter: (p: string) => void;
  setGenreFilter: (g: string) => void;
  watchlistIds: string[];
  pendingWatchlistIds: string[];
  onToggleWatchlist?: (seriesId: string) => void;
  watchlistOnly?: boolean;
  watchlistLoading: boolean;
  watchlistError: string | null;
}) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { searchTerm, sortBy, displayCount } = readLeaderboardQuery(searchParams);

  const updateSearchParam = useCallback((key: string, value: string) => {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const handleSearchTermChange = useCallback((value: string) => updateSearchParam('q', value), [updateSearchParam]);
  const handleSortChange = useCallback((value: 'score' | 'growth' | 'new') => {
    updateSearchParam('sort', value === 'score' ? '' : value);
  }, [updateSearchParam]);
  const handleShowMore = useCallback(() => {
    updateSearchParam('show', String(Math.min(200, displayCount + 20)));
  }, [updateSearchParam, displayCount]);
  const handleSelectBattle = useCallback((a: string, b: string) => navigate(`/arena/${a}/${b}`), [navigate]);

  useEffect(() => {
    document.title = watchlistOnly ? 'TV Arena — Your Watchlist' : 'TV Arena — Viewership Leaderboard';
  }, [watchlistOnly]);

  const rankedShows = useMemo(() => {
    const normalizedQuery = searchTerm.trim().toLowerCase();
    const watchlistSet = watchlistOnly ? new Set(watchlistIds) : null;
    const filtered: SeriesItem[] = [];
    for (let i = 0; i < seriesList.length; i++) {
      const s = seriesList[i];
      if (platformFilter !== 'ALL' && s.network_group !== platformFilter) continue;
      if (genreFilter !== 'ALL' && s.genre_group !== genreFilter) continue;
      if (watchlistSet && !watchlistSet.has(s.id)) continue;
      if (normalizedQuery && !s.title.toLowerCase().includes(normalizedQuery)) continue;
      filtered.push(s);
    }
    return filtered.sort((a, b) => {
      if (sortBy === 'growth') {
        return (b.delta_pct ?? Number.NEGATIVE_INFINITY) - (a.delta_pct ?? Number.NEGATIVE_INFINITY)
          || titleCollator.compare(a.title, b.title);
      }
      if (sortBy === 'new') {
        const aIsNew = a.delta_pct == null;
        const bIsNew = b.delta_pct == null;
        return Number(bIsNew) - Number(aIsNew) || titleCollator.compare(a.title, b.title);
      }
      return Number(b.buzz_score || 0) - Number(a.buzz_score || 0)
        || (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER)
        || titleCollator.compare(a.title, b.title);
    });
  }, [seriesList, platformFilter, genreFilter, searchTerm, sortBy, watchlistOnly, watchlistIds]);

  const maxScore = useMemo(() => {
    const top = rankedShows[0];
    if (!top) return 1;
    return Number(top.buzz_score || 1);
  }, [rankedShows]);

  return (
    <LeaderboardTable
      rankedShows={rankedShows}
      searchTerm={searchTerm}
      sortBy={sortBy}
      displayCount={displayCount}
      onSearchTermChange={handleSearchTermChange}
      onSortChange={handleSortChange}
      onShowMore={handleShowMore}
      platformFilter={platformFilter}
      genreFilter={genreFilter}
      availablePlatforms={availablePlatforms}
      availableGenres={availableGenres}
      maxLeaderboardViewers={maxScore}
      setPlatformFilter={setPlatformFilter}
      setGenreFilter={setGenreFilter}
      onSelectBattle={handleSelectBattle}
      watchlistIds={watchlistIds}
      pendingWatchlistIds={pendingWatchlistIds}
      onToggleWatchlist={onToggleWatchlist}
      watchlistOnly={watchlistOnly}
      watchlistLoading={watchlistLoading}
      watchlistError={watchlistError}
    />
  );
}

function WatchlistSignInPrompt({ onOpenAuth }: { onOpenAuth: () => void }) {
  const navigate = useNavigate();
  return (
    <main className="w-full max-w-4xl rounded-[28px] bg-white/90 p-8 text-center shadow-card">
      <h2 className="font-serif text-2xl text-arena-charcoal">Sign in to use your watchlist</h2>
      <p className="mt-2 text-sm text-arena-muted">Your saved shows are private to your account.</p>
      <div className="mt-5 flex items-center justify-center gap-3">
        <button
          type="button"
          onClick={onOpenAuth}
          className="rounded-full bg-arena-terracotta px-5 py-2 text-sm font-semibold text-white hover:bg-arena-terracottaHover transition-colors"
        >
          Sign in
        </button>
        <button
          type="button"
          onClick={() => navigate('/')}
          className="rounded-full border border-stone-200 bg-white px-5 py-2 text-sm font-semibold text-arena-charcoal hover:bg-stone-50 transition-colors"
        >
          Explore Leaderboard
        </button>
      </div>
    </main>
  );
}

// Wrapper for Arena Route (/arena, /arena/:a/:b)
function ArenaRouteWrapper({ seriesList }: { seriesList: SeriesItem[] }) {
  const { a, b } = useParams<{ a?: string; b?: string }>();
  const navigate = useNavigate();

  const [leftSearch, setLeftSearch] = useState('');
  const [rightSearch, setRightSearch] = useState('');
  const [leftDropdownOpen, setLeftDropdownOpen] = useState(false);
  const [rightDropdownOpen, setRightDropdownOpen] = useState(false);

  const validLeft = a ? seriesList.find((s) => s.slug === a) : null;
  const validRight = b ? seriesList.find((s) => s.slug === b) : null;

  const leftShow = validLeft || seriesList[0] || null;
  const rightShow =
    validRight || (seriesList.length > 1 ? seriesList[1] : seriesList[0]) || null;

  // Clean URL if invalid, unmatching, or missing slugs
  useEffect(() => {
    if (seriesList.length < 2) return;
    const defaultA = seriesList[0].slug;
    const defaultB = seriesList[1].slug;

    if (!a || !b || !validLeft || !validRight || leftShow.slug === rightShow.slug) {
      navigate(`/arena/${leftShow?.slug || defaultA}/${rightShow?.slug || defaultB}`, {
        replace: true,
      });
    }
  }, [a, b, validLeft, validRight, leftShow, rightShow, seriesList, navigate]);

  useEffect(() => {
    if (leftShow && rightShow) {
      document.title = `${leftShow.title} vs ${rightShow.title} — TV Arena Battle`;
      setLeftSearch(leftShow.title);
      setRightSearch(rightShow.title);
    }
  }, [leftShow, rightShow]);

  const arenaStats: ArenaStats | null = useMemo(() => {
    if (!leftShow || !rightShow) return null;
    return computeArenaStats(leftShow, rightShow);
  }, [leftShow, rightShow]);

  if (!leftShow || !rightShow || !arenaStats) {
    return <RouteLoadingFallback />;
  }

  return (
    <ArenaContenders
      seriesList={seriesList}
      leftShow={leftShow}
      rightShow={rightShow}
      leftSearch={leftSearch}
      rightSearch={rightSearch}
      leftDropdownOpen={leftDropdownOpen}
      rightDropdownOpen={rightDropdownOpen}
      setLeftSearch={setLeftSearch}
      setRightSearch={setRightSearch}
      setLeftDropdownOpen={setLeftDropdownOpen}
      setRightDropdownOpen={setRightDropdownOpen}
      onSelectLeftShow={(show) => {
        setLeftSearch(show.title);
        navigate(`/arena/${show.slug}/${rightShow.slug}`);
      }}
      onSelectRightShow={(show) => {
        setRightSearch(show.title);
        navigate(`/arena/${leftShow.slug}/${show.slug}`);
      }}
      onSwapShows={() => {
        setLeftSearch(rightShow.title);
        setRightSearch(leftShow.title);
        navigate(`/arena/${rightShow.slug}/${leftShow.slug}`);
      }}
      arenaStats={arenaStats}
    />
  );
}

// Wrapper for Charts Route (/charts, /charts/:slug) with ?range= URL state
function ChartsRouteWrapper({ seriesList }: { seriesList: SeriesItem[] }) {
  const { slug } = useParams<{ slug?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();

  const rangeParam = searchParams.get('range');
  const validRanges: ChartRange[] = ['7D', '30D', '90D', 'All-Time'];
  const chartRange: ChartRange =
    rangeParam === 'All' || rangeParam === 'ALL' || rangeParam === 'All-Time'
      ? 'All-Time'
      : rangeParam && validRanges.includes(rangeParam as ChartRange)
      ? (rangeParam as ChartRange)
      : '30D';

  const setChartRange = (range: ChartRange) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('range', range);
        return next;
      },
      { replace: true }
    );
  };

  useEffect(() => {
    if (slug) {
      const show = seriesList.find((s) => s.slug === slug);
      document.title = show
        ? `${show.title} — Engagement Trajectory | TV Arena`
        : 'TV Arena — Multi-Series Trajectory';
    } else {
      document.title = 'TV Arena — Multi-Series Trajectory';
    }
  }, [slug, seriesList]);

  return (
    <TrajectoryChart
      seriesList={seriesList}
      chartRange={chartRange}
      setChartRange={setChartRange}
      focusedSlug={slug}
    />
  );
}

// Wrapper for Guess Route (/guess, /guess/daily)
function GuessRouteWrapper({
  seriesList,
  isDaily = false,
  onOpenAuth,
  onOpenLearnToPlay,
}: {
  seriesList: SeriesItem[];
  isDaily?: boolean;
  onOpenAuth: () => void;
  onOpenLearnToPlay: () => void;
}) {
  const navigate = useNavigate();

  useEffect(() => {
    document.title = isDaily
      ? 'TV Arena — Daily Challenge 🎯'
      : 'TV Arena — Guess Trivia';
  }, [isDaily]);

  return (
    <TriviaGame
      seriesList={seriesList}
      initialMode={isDaily ? 'daily' : 'endless'}
      onViewLeaderboard={() => navigate('/')}
      onOpenAuth={onOpenAuth}
      onOpenLearnToPlay={onOpenLearnToPlay}
    />
  );
}

export default function App() {
  const { user, signOut, passwordRecovery, clearPasswordRecovery } = useAuth();
  const watchlist = useWatchlist(user?.id);
  const navigate = useNavigate();
  const location = useLocation();

  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<AuthModalMode>('signin');
  const [isMethodologyOpen, setIsMethodologyOpen] = useState(false);
  const [isLearnModalOpen, setIsLearnModalOpen] = useState(false);
  const [isHealthModalOpen, setIsHealthModalOpen] = useState(false);
  useEscapeKey(isHealthModalOpen, () => setIsHealthModalOpen(false));
  const [seriesList, setSeriesList] = useState<SeriesItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [dbError, setDbError] = useState<string | null>(null);
  const [viewWarning, setViewWarning] = useState<string | null>(null);
  const [snapshotTime, setSnapshotTime] = useState<string | null>(null);
  const isOnline = useOnlineStatus();

  useEffect(() => {
    if (user && passwordRecovery) {
      setAuthModalMode('update-password');
      setIsAuthModalOpen(true);
    }
  }, [user, passwordRecovery]);

  const closeAuthModal = (reason: 'dismiss' | 'success' = 'dismiss') => {
    setIsAuthModalOpen(false);
    setAuthModalMode('signin');
    clearPasswordRecovery();
    if (location.search.includes('password-reset=1') || location.search.includes('mode=update-password')) {
      navigate('/', { replace: true });
    } else if (reason === 'dismiss' && !user && location.pathname.startsWith('/watchlist')) {
      navigate('/', { replace: true });
    }
  };

  // Leaderboard Filter State
  const [platformFilter, setPlatformFilter] = useState<string>('ALL');
  const [genreFilter, setGenreFilter] = useState<string>('ALL');

  // Guess Best Streak from local storage read once on mount
  const [bestStreak] = useState<number>(() => Number(localStorage.getItem('tv_arena_best_streak') || '0'));
  const hasStartedDataLoadRef = useRef(false);
  const routeNeedsSeriesData = !location.pathname.startsWith('/daily/') && !isDevelopersPath(location.pathname);

  // Determine active tab from URL pathname
  const activeTab: TabKey = useMemo(() => {
    if (location.pathname.startsWith('/for-you')) return 'for-you';
    if (location.pathname.startsWith('/arena')) return 'arena';
    if (location.pathname.startsWith('/charts')) return 'charts';
    if (location.pathname.startsWith('/guess')) return 'guess';
    if (location.pathname.startsWith('/movers')) return 'movers';
    if (location.pathname.startsWith('/watchlist')) return 'watchlist';
    if (location.pathname.startsWith('/friends')) return 'friends';
    if (location.pathname.startsWith('/hall-of-fame')) return 'records';
    if (location.pathname.startsWith('/insights')) return 'insights';
    if (location.pathname.startsWith('/articles') || location.pathname.startsWith('/editorial')) return 'articles';
    if (isDevelopersPath(location.pathname)) return 'developers';
    return 'leaderboard';
  }, [location.pathname]);

  // Load static snapshot and live Supabase queries in parallel (eliminating sequential round-trip waterfall).
  // Skip entirely on routes that do not consume seriesList (/daily/:n, /developers).
  useEffect(() => {
    if (!routeNeedsSeriesData || hasStartedDataLoadRef.current) return;
    hasStartedDataLoadRef.current = true;
    let active = true;
    let completed = false;
    let liveResolved = false;
    let hasSnapshot = false;

    async function loadData() {
      setIsLoading(true);
      setDbError(null);

      const snapshotPromise = fetchArenaSnapshot().then((snapshot) => {
        if (!active || !snapshot || liveResolved) return;
        const derived = deriveHistoricalRanks(snapshot.series);
        const hydratedSeries = snapshot.series.map((s) => ({
          ...s,
          daily_ranks: s.daily_ranks && s.daily_ranks.length > 0 ? s.daily_ranks : derived.get(s.id) || [],
        }));
        hasSnapshot = true;
        setSnapshotTime(snapshot.generated_at);
        setSeriesList(hydratedSeries);
        setViewWarning(null);
        setIsLoading(false);
      });

      if (!supabase) {
        await snapshotPromise;
        if (active && !hasSnapshot) {
          setIsLoading(false);
        }
        completed = active;
        return;
      }

      const client = supabase;
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
      const sevenDaysAgoStr = sevenDaysAgo.toISOString().split('T')[0];

      // Fire all 5 independent Supabase queries concurrently alongside snapshot.json.
      const [
        { data, error },
        { data: recentAggregated, error: aggError },
        { data: eventsData },
        { data: breakoutData },
        { data: contributionData },
      ] = await Promise.all([
        client.from('series_leaderboard').select('*'),
        client.from('series_recent_telemetry').select('series_id, daily_series, daily_dates, daily_ranks'),
        client.from('series_events').select('id, series_id, event_date, kind, label, source').order('event_date', { ascending: true }),
        client.from('series_breakouts').select('series_id, reason, detected_date').gte('detected_date', sevenDaysAgoStr).order('detected_date', { ascending: false }),
        client.from('series_signal_contributions').select('*'),
      ]);

      // Wait briefly if snapshot finished or keep live as source of truth
      if (!active) return;

      if (error) {
        await snapshotPromise;
        if (!active) return;
        if (!hasSnapshot) {
          setViewWarning(`Failed to query dynamic 'series_leaderboard' view (${error.message}).`);
          setDbError(error.message);
        }
        setIsLoading(false);
        completed = true;
        return;
      }

      liveResolved = true;
      setViewWarning(null);

      if (!data || data.length === 0) {
        setSeriesList([]);
        setIsLoading(false);
        completed = true;
        return;
      }

      const telemetryValuesMap = new Map<string, number[]>();
      const telemetryDatesMap = new Map<string, string[]>();
      const telemetryRanksMap = new Map<string, number[]>();

      if (!aggError && recentAggregated && recentAggregated.length > 0) {
        for (const row of recentAggregated) {
          telemetryValuesMap.set(row.series_id, (row.daily_series || []).map(Number));
          telemetryDatesMap.set(row.series_id, row.daily_dates || []);
          telemetryRanksMap.set(row.series_id, (row.daily_ranks || []).map(Number));
        }
      } else {
        // Fallback: paged query through raw daily scores using .range() to prevent 1,000-row cutoff
        const ninetyDaysAgo = new Date();
        ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);
        const startDateStr = ninetyDaysAgo.toISOString().split('T')[0];
        const PAGE_SIZE = 1000;
        let from = 0;
        const telemetryPages: Array<Array<{ series_id: string; daily_score: number | null; recorded_date: string }>> = [];
        while (true) {
          const { data: page, error: pageErr } = await client
            .from('series_daily_scores')
            .select('series_id, daily_score, recorded_date')
            .gte('recorded_date', startDateStr)
            .order('recorded_date', { ascending: true })
            .order('series_id', { ascending: true })
            .range(from, from + PAGE_SIZE - 1);

          if (pageErr || !page || page.length === 0) break;
          telemetryPages.push(page);
          if (page.length < PAGE_SIZE) break;
          from += PAGE_SIZE;
        }
        for (const row of orderTelemetryPages(telemetryPages)) {
          let arr = telemetryValuesMap.get(row.series_id);
          if (!arr) { arr = []; telemetryValuesMap.set(row.series_id, arr); }
          arr.push(Number(row.daily_score ?? 0));

          let dateArr = telemetryDatesMap.get(row.series_id);
          if (!dateArr) { dateArr = []; telemetryDatesMap.set(row.series_id, dateArr); }
          dateArr.push(String(row.recorded_date));
        }
      }

      if (!active) return;

      const eventsMap = new Map<string, any[]>();
      if (eventsData) {
        for (const ev of eventsData as any[]) {
          let arr = eventsMap.get(ev.series_id);
          if (!arr) { arr = []; eventsMap.set(ev.series_id, arr); }
          arr.push(ev);
        }
      }

      const breakoutMap = new Map<string, string>();
      if (breakoutData) {
        for (const b of breakoutData as any[]) {
          if (!breakoutMap.has(b.series_id)) {
            breakoutMap.set(b.series_id, b.reason);
          }
        }
      }

      const contributionMap = new Map<string, any>();
      if (contributionData) {
        for (const row of contributionData as any[]) {
          contributionMap.set(row.series_id, {
            wiki_contribution: Number(row.wiki_contribution),
            reddit_contribution: Number(row.reddit_contribution),
            telemetry_days: row.telemetry_days,
            reddit_observed_days: row.reddit_observed_days,
            last_wiki_date: row.last_wiki_date || null,
            last_reddit_date: row.last_reddit_date || null,
            wiki_observed_days: row.wiki_observed_days,
          });
        }
      }

      const mapped: SeriesItem[] = data.map((row: any) => {
        const score = leaderboardScore(row);
        return {
          ...row,
          buzz_score: score,
          delta_pct: row.delta_pct !== null && row.delta_pct !== undefined ? Number(row.delta_pct) : null,
          daily_series: telemetryValuesMap.get(row.id) || [score],
          daily_dates: telemetryDatesMap.get(row.id) || [],
          daily_ranks: telemetryRanksMap.get(row.id) || [],
          events: eventsMap.get(row.id) || [],
          is_breakout: breakoutMap.has(row.id),
          breakout_reason: breakoutMap.get(row.id),
          signal_contributions: contributionMap.get(row.id),
        };
      });

      const needsDerivedRanks = mapped.some((s) => (!s.daily_ranks || s.daily_ranks.length === 0) && s.daily_series.length > 0);
      if (needsDerivedRanks) {
        const derivedMap = deriveHistoricalRanks(mapped);
        for (const s of mapped) {
          if (!s.daily_ranks || s.daily_ranks.length === 0) {
            s.daily_ranks = derivedMap.get(s.id) || [];
          }
        }
      }

      setSeriesList(mapped);
      setIsLoading(false);
      completed = true;
    }

    void loadData();
    return () => {
      active = false;
      if (!completed) {
        hasStartedDataLoadRef.current = false;
      }
    };
  }, [routeNeedsSeriesData]);


  // Available platforms and genres dynamically derived from dataset
  const availablePlatforms = useMemo(() => {
    const set = new Set<string>();
    for (const s of seriesList) {
      if (s.network_group) set.add(s.network_group);
    }
    return ['ALL', ...Array.from(set).sort()];
  }, [seriesList]);

  const availableGenres = useMemo(() => {
    const set = new Set<string>();
    for (const s of seriesList) {
      if (s.genre_group) set.add(s.genre_group);
    }
    return ['ALL', ...Array.from(set).sort()];
  }, [seriesList]);

  if (location.pathname.startsWith('/daily/')) {
    return (
      <Suspense fallback={<RouteLoadingFallback />}>
        <Routes>
          <Route path="/daily/:n" element={<DailySharePage />} />
          <Route
            path="*"
            element={
              <div className="min-h-screen bg-arena-sand flex flex-col items-center justify-center p-4 text-arena-charcoal">
                <NotFoundView />
              </div>
            }
          />
        </Routes>
      </Suspense>
    );
  }

  // Chrome-less widget for iframes (no header, nav, modals or auth).
  if (isEmbedPath(location.pathname)) {
    return (
      <Suspense fallback={null}>
        <EmbedLeaderboard
          seriesList={seriesList}
          isLoading={isLoading}
          error={dbError ?? (!isSupabaseConfigured && seriesList.length === 0 ? 'unavailable' : null)}
        />
      </Suspense>
    );
  }

  const isEditorialRoute =
    location.pathname.startsWith('/articles') || location.pathname.startsWith('/editorial');
  const isDeveloperRoute = isDevelopersPath(location.pathname);
  const bypassDbGate = isEditorialRoute || isDeveloperRoute;

  // When static data is available, keep the app usable without Supabase.
  // Editorial and Developer Portal routes stay readable and surface honest fallbacks inline.
  if (!bypassDbGate && ((!isSupabaseConfigured && seriesList.length === 0) || dbError)) {
    return (
      <Suspense fallback={<RouteLoadingFallback />}>
        <DatabaseStatusCard
          type={!isSupabaseConfigured ? 'unconfigured' : 'error'}
          errorMessage={dbError}
          viewWarning={viewWarning}
        />
      </Suspense>
    );
  }

  // Loading state while initially fetching live database rows
  if (!bypassDbGate && isLoading && seriesList.length === 0) {
    return (
      <div className="min-h-screen bg-arena-sand flex flex-col items-center justify-center p-4">
        <header className="w-full text-center mb-6">
          <h1 className="text-3xl sm:text-5xl font-serif tracking-tight font-medium text-arena-charcoal">
            TV <span className="italic text-arena-terracotta font-semibold">Arena</span>
          </h1>
          <p className="text-[10px] sm:text-xs uppercase tracking-[0.22em] text-arena-muted font-semibold mt-1">
            Global TV Engagement Intelligence
          </p>
        </header>
        <div className="inline-flex items-center gap-3 px-5 py-3 rounded-full bg-white/80 border border-arena-border shadow-sm text-arena-muted text-xs font-medium">
          <div className="w-4 h-4 rounded-full border-2 border-arena-border border-t-arena-terracotta animate-spin" />
          <span>Synchronizing live television metrics...</span>
        </div>
      </div>
    );
  }

  const navItems = [
    { label: 'Leaderboard', tabKey: 'leaderboard' as TabKey, path: '/' },
    { label: 'For You', tabKey: 'for-you' as TabKey, path: '/for-you' },
    { label: 'Contenders', tabKey: 'arena' as TabKey, path: '/arena' },
    { label: 'Charts', tabKey: 'charts' as TabKey, path: '/charts' },
    { label: 'Guess', tabKey: 'guess' as TabKey, path: '/guess' },
    { label: 'Movers', tabKey: 'movers' as TabKey, path: '/movers' },
    { label: 'Hall of Fame', tabKey: 'records' as TabKey, path: '/hall-of-fame' },
    { label: 'Insights', tabKey: 'insights' as TabKey, path: '/insights' },
    { label: 'Articles', tabKey: 'articles' as TabKey, path: '/articles' },
    { label: 'Developers', tabKey: 'developers' as TabKey, path: '/developers' },
    ...(user ? [{ label: 'Watchlist', tabKey: 'watchlist' as TabKey, path: '/watchlist' }] : []),
    ...(user ? [{ label: 'Friends', tabKey: 'friends' as TabKey, path: '/friends' }] : []),
  ];

  const leaderboardProps = {
    seriesList,
    platformFilter,
    genreFilter,
    availablePlatforms,
    availableGenres,
    setPlatformFilter,
    setGenreFilter,
    watchlistIds: watchlist.seriesIds,
    pendingWatchlistIds: watchlist.pendingSeriesIds,
    onToggleWatchlist: user ? watchlist.toggle : () => setIsAuthModalOpen(true),
    watchlistLoading: watchlist.isLoading,
    watchlistError: watchlist.error,
  };

  return (
    <div className="min-h-screen bg-arena-sand flex flex-col items-center justify-start text-arena-charcoal">
      <OfflineBanner isOnline={isOnline} snapshotTime={snapshotTime} />
      <div className="w-full max-w-6xl flex flex-col items-center justify-start py-4 sm:py-10 px-3 sm:px-6">
        {/* Top Floating User Profile Header */}
      <div className="w-full max-w-4xl flex items-center justify-end mb-3 sm:mb-4 px-2">
        <UserProfileDropdown
          user={user}
          bestStreak={bestStreak}
          onSelectTab={(tab) => {
            if (tab === 'leaderboard') navigate('/');
            else navigate(`/${tab}`);
          }}
          onOpenAuth={() => setIsAuthModalOpen(true)}
          onSignOut={signOut}
          onOpenMethodology={() => setIsMethodologyOpen(true)}
          onOpenLearnToPlay={() => setIsLearnModalOpen(true)}
        />
      </div>

      {/* Shared Brand Header */}
      <header className="w-full text-center mb-5 sm:mb-8">
        <h1
          onClick={() => navigate('/')}
          className="text-3xl sm:text-5xl font-serif tracking-tight font-medium text-arena-charcoal cursor-pointer"
        >
          TV <span className="italic text-arena-terracotta font-semibold">Arena</span>
        </h1>
        <p className="text-[10px] sm:text-xs uppercase tracking-[0.22em] sm:tracking-[0.24em] text-arena-muted font-semibold mt-1 sm:mt-1.5">
          Global TV Engagement Intelligence
        </p>
      </header>

      {/* Shared Navigation Pill */}
      <nav aria-label="Main Navigation" className="mb-6 sm:mb-12 max-w-full px-2 py-2">
        <div className="inline-flex flex-wrap items-center justify-center gap-0.5 sm:gap-1 bg-white p-1 sm:p-1.5 rounded-3xl sm:rounded-full border border-arena-border shadow-nav-pill">
          {navItems.map((item) => (
            <button
              key={item.tabKey}
              onClick={() => navigate(item.path)}
              className={`px-3 sm:px-4 py-1.5 sm:py-2 text-[11px] sm:text-xs font-semibold tracking-wider uppercase rounded-full cursor-pointer whitespace-nowrap ${
                activeTab === item.tabKey
                  ? 'text-white bg-arena-terracotta shadow-pill'
                  : 'text-arena-muted hover:text-arena-charcoal'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </nav>

      {/* Code-Split Route Views */}
      <Suspense fallback={<RouteLoadingFallback />}>
        <Routes>
          <Route path="/" element={<LeaderboardRouteWrapper {...leaderboardProps} />} />
          <Route
            path="/for-you"
            element={
              <ForYouView
                seriesList={seriesList}
                watchlistIds={watchlist.seriesIds}
                pendingWatchlistIds={watchlist.pendingSeriesIds}
                watchlistLoading={watchlist.isLoading}
                watchlistError={watchlist.error}
                onToggleWatchlist={user ? watchlist.toggle : () => setIsAuthModalOpen(true)}
                onOpenAuth={() => setIsAuthModalOpen(true)}
              />
            }
          />
          <Route
            path="/watchlist"
            element={user
              ? <LeaderboardRouteWrapper {...leaderboardProps} watchlistOnly />
              : <WatchlistSignInPrompt onOpenAuth={() => setIsAuthModalOpen(true)} />}
          />
          <Route
            path="/arena"
            element={<ArenaRouteWrapper seriesList={seriesList} />}
          />
          <Route
            path="/arena/:a/:b"
            element={<ArenaRouteWrapper seriesList={seriesList} />}
          />
          <Route
            path="/contenders"
            element={<Navigate to="/arena" replace />}
          />
          <Route
            path="/charts"
            element={<ChartsRouteWrapper seriesList={seriesList} />}
          />
          <Route
            path="/charts/:slug"
            element={<ChartsRouteWrapper seriesList={seriesList} />}
          />
          <Route
            path="/guess"
            element={
              <GuessRouteWrapper
                seriesList={seriesList}
                isDaily={false}
                onOpenAuth={() => setIsAuthModalOpen(true)}
                onOpenLearnToPlay={() => setIsLearnModalOpen(true)}
              />
            }
          />
          <Route
            path="/guess/daily"
            element={
              <GuessRouteWrapper
                seriesList={seriesList}
                isDaily={true}
                onOpenAuth={() => setIsAuthModalOpen(true)}
                onOpenLearnToPlay={() => setIsLearnModalOpen(true)}
              />
            }
          />
          <Route
            path="/show/:slug"
            element={
              <ShowDetailView
                seriesList={seriesList}
                watchlistIds={watchlist.seriesIds}
                pendingWatchlistIds={watchlist.pendingSeriesIds}
                onToggleWatchlist={user ? watchlist.toggle : () => setIsAuthModalOpen(true)}
                watchlistError={watchlist.error}
                onOpenAuth={() => setIsAuthModalOpen(true)}
              />
            }
          />
          <Route path="/movers" element={<MoversView seriesList={seriesList} />} />
          <Route path="/friends" element={<FriendsView onOpenAuth={() => setIsAuthModalOpen(true)} />} />
          <Route path="/hall-of-fame" element={<HallOfFameView />} />
          <Route path="/insights" element={<InsightsView />} />
          <Route path="/articles" element={<ArticlesIndexView seriesList={seriesList} />} />
          <Route
            path="/articles/:slug"
            element={<ArticleDetailView seriesList={seriesList} telemetryLoading={isLoading} />}
          />
          <Route path="/editorial" element={<Navigate to="/articles" replace />} />
          <Route path="/editorial/:slug" element={<EditorialSlugRedirect />} />
          <Route
            path="/history"
            element={<DailyHistoryView user={user} onOpenAuth={() => setIsAuthModalOpen(true)} />}
          />
          <Route
            path="/developers"
            element={<DeveloperPortalView onOpenAuth={() => setIsAuthModalOpen(true)} />}
          />
          <Route path="/developer" element={<Navigate to="/developers" replace />} />
          <Route path="/api-docs" element={<Navigate to="/developers" replace />} />
          <Route path="*" element={<NotFoundView />} />
        </Routes>
      </Suspense>

      {/* Shared Trending Battles Footer */}
      <footer className="mt-8 sm:mt-10 flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 text-xs text-arena-muted">
        <span className="text-[10px] sm:text-[11px] uppercase tracking-wider font-semibold">
          Trending Battles:
        </span>
        <button
          onClick={() => navigate('/arena/the-last-of-us/fallout')}
          className="px-2.5 sm:px-3.5 py-1 sm:py-1.5 bg-white/70 hover:bg-white rounded-full border border-arena-border transition-colors text-[11px] sm:text-xs cursor-pointer"
        >
          The Last of Us vs Fallout
        </button>
        <button
          onClick={() => navigate('/arena/succession/the-bear')}
          className="px-2.5 sm:px-3.5 py-1 sm:py-1.5 bg-white/70 hover:bg-white rounded-full border border-arena-border transition-colors text-[11px] sm:text-xs cursor-pointer"
        >
          Succession vs The Bear
        </button>
        <button
          onClick={() => navigate('/arena/severance/silo')}
          className="px-2.5 sm:px-3.5 py-1 sm:py-1.5 bg-white/70 hover:bg-white rounded-full border border-arena-border transition-colors text-[11px] sm:text-xs cursor-pointer"
        >
          Severance vs Silo
        </button>

        <span className="mx-1 text-arena-border">|</span>

        <button
          type="button"
          onClick={() => setIsHealthModalOpen(true)}
          className="px-2.5 sm:px-3 py-1 bg-white/70 hover:bg-white rounded-full border border-arena-border transition-colors text-[11px] sm:text-xs flex items-center gap-1.5 cursor-pointer font-medium text-stone-700"
          title="Inspect Operational Pipeline Health"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
          <span>Pipeline Health</span>
        </button>

        <button
          type="button"
          onClick={() => navigate('/developers')}
          className="px-2.5 sm:px-3 py-1 bg-white/70 hover:bg-white rounded-full border border-arena-border transition-colors text-[11px] sm:text-xs font-medium text-stone-700 cursor-pointer"
        >
          Developers &amp; API
        </button>
      </footer>

      {isHealthModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-900/30 backdrop-blur-sm overflow-y-auto"
          onClick={() => setIsHealthModalOpen(false)}
        >
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-xl">
            <Suspense fallback={<RouteLoadingFallback />}>
              <DatabaseStatusCard
                type="healthy"
                viewWarning={viewWarning}
                onClose={() => setIsHealthModalOpen(false)}
              />
            </Suspense>
          </div>
        </div>
      )}

      {/* Minimalist Learn to Play Button positioned below Trending Battles as requested */}
      <div className="mt-2.5 sm:mt-3 flex items-center justify-center">
        <button
          type="button"
          onClick={() => setIsLearnModalOpen(true)}
          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-white/75 hover:bg-white border border-stone-200/90 hover:border-stone-300 text-stone-600 hover:text-stone-900 text-[11px] sm:text-xs font-medium tracking-wide shadow-sm transition-colors duration-150 cursor-pointer hover:shadow"
        >
          <svg className="w-3.5 h-3.5 text-arena-terracotta" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="10" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 16v-4m0-4h.01" />
          </svg>
          <span>Learn to Play</span>
        </button>
      </div>

      <Suspense fallback={null}>
        {isAuthModalOpen && (
          <AuthModal isOpen={isAuthModalOpen} onClose={closeAuthModal} initialMode={authModalMode} />
        )}
        {isMethodologyOpen && (
          <MethodologyModal
            isOpen={isMethodologyOpen}
            onClose={() => setIsMethodologyOpen(false)}
          />
        )}
        {isLearnModalOpen && (
          <LearnToPlayModal
            isOpen={isLearnModalOpen}
            onClose={() => setIsLearnModalOpen(false)}
          />
        )}
      </Suspense>
      </div>
    </div>
  );
}
