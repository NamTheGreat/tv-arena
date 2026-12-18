import { isSupabaseConfigured, SeriesEvent, SeriesItem, supabase } from './supabase';

export const MIN_WATCHLIST_FOR_RECOMMENDATIONS = 3;

export const RECOMMENDATION_WEIGHTS = {
  collaborative: 0.4,
  affinity: 0.25,
  trajectory: 0.2,
  breakout: 0.15,
} as const;

export type RecommendationReasonType = 'collaborative' | 'affinity' | 'trajectory' | 'breakout';

export interface ForYouRecommendationRow {
  series_id: string;
  total_score: number;
  collaborative_score: number;
  affinity_score: number;
  trajectory_score: number;
  breakout_score: number;
  matched_genre: string | null;
  matched_network: string | null;
  reason_type: RecommendationReasonType;
  similar_to_series_id: string | null;
}

export interface ForYouRecommendation {
  series: SeriesItem;
  totalScore: number;
  collaborativeScore: number;
  affinityScore: number;
  trajectoryScore: number;
  breakoutScore: number;
  matchedGenre: string | null;
  matchedNetwork: string | null;
  reasonType: RecommendationReasonType;
  reasonLabel: string;
  similarToSeries: SeriesItem | null;
}

export interface WatchedShowUpdate {
  series: SeriesItem;
  rank: number | null;
  buzzScore: number;
  deltaPct: number | null;
  trend: 'up' | 'down' | 'steady' | 'new';
  isBreakout: boolean;
  breakoutReason?: string;
  latestEvent: SeriesEvent | null;
}

export interface BreakoutAlert {
  series: SeriesItem;
  reason: string;
  isWatchlisted: boolean;
  matchesTaste: boolean;
  badgeLabel: string;
}

export interface TasteProfile {
  topGenres: { name: string; share: number }[];
  topNetworks: { name: string; share: number }[];
  genreShares: Map<string, number>;
  networkShares: Map<string, number>;
  avgLogScore: number;
}

export interface UnlockProgress {
  unlocked: boolean;
  current: number;
  required: number;
  remaining: number;
}

export function getSeriesScore(series: Pick<SeriesItem, 'current_7d_score' | 'buzz_score'>): number {
  return Number(series.current_7d_score ?? series.buzz_score ?? 0);
}

export function getForYouUnlockProgress(watchlistCount: number): UnlockProgress {
  const current = Math.max(0, Math.floor(watchlistCount));
  const remaining = Math.max(0, MIN_WATCHLIST_FOR_RECOMMENDATIONS - current);
  return {
    unlocked: current >= MIN_WATCHLIST_FOR_RECOMMENDATIONS,
    current,
    required: MIN_WATCHLIST_FOR_RECOMMENDATIONS,
    remaining,
  };
}

function normalizeReasonType(value: string): RecommendationReasonType {
  if (value === 'collaborative' || value === 'affinity' || value === 'trajectory' || value === 'breakout') {
    return value;
  }
  return 'affinity';
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/**
 * Derives genre, network, and buzz-scale preferences from the user's watchlisted shows.
 * Ignores generic 'Other' network groups so non-specific networks do not create false affinity.
 */
export function computeTasteProfile(seriesList: SeriesItem[], watchlistIds: string[]): TasteProfile {
  const watchSet = new Set(watchlistIds);
  const watched = seriesList.filter((s) => watchSet.has(s.id));
  const genreCounts = new Map<string, number>();
  const networkCounts = new Map<string, number>();
  let logSum = 0;
  let positiveCount = 0;

  for (const show of watched) {
    if (show.genre_group) {
      genreCounts.set(show.genre_group, (genreCounts.get(show.genre_group) ?? 0) + 1);
    }
    if (show.network_group && show.network_group !== 'Other') {
      networkCounts.set(show.network_group, (networkCounts.get(show.network_group) ?? 0) + 1);
    }
    const score = getSeriesScore(show);
    if (score > 0) {
      logSum += Math.log1p(score);
      positiveCount += 1;
    }
  }

  const total = watched.length || 1;
  const genreShares = new Map<string, number>();
  for (const [k, count] of genreCounts) genreShares.set(k, count / total);

  const networkShares = new Map<string, number>();
  for (const [k, count] of networkCounts) networkShares.set(k, count / total);

  const sortShares = (map: Map<string, number>) =>
    [...map.entries()]
      .map(([name, share]) => ({ name, share }))
      .sort((a, b) => b.share - a.share || a.name.localeCompare(b.name));

  return {
    topGenres: sortShares(genreShares),
    topNetworks: sortShares(networkShares),
    genreShares,
    networkShares,
    avgLogScore: positiveCount > 0 ? logSum / positiveCount : 0,
  };
}

/**
 * Computes positive Pearson correlation (>= 0) between two shows' trailing daily engagement curves.
 * Aligns on daily_dates when both series carry date labels; requires >= 7 overlapping days with variance.
 */
export function computeTrajectoryCorrelation(seriesA: SeriesItem, seriesB: SeriesItem): number | null {
  const valuesA = seriesA.daily_series || [];
  const valuesB = seriesB.daily_series || [];
  const datesA = seriesA.daily_dates || [];
  const datesB = seriesB.daily_dates || [];

  const pairs: [number, number][] = [];
  if (datesA.length === valuesA.length && datesB.length === valuesB.length && datesA.length > 0 && datesB.length > 0) {
    const mapA = new Map<string, number>();
    for (let i = 0; i < datesA.length; i += 1) {
      mapA.set(datesA[i], Number(valuesA[i] ?? 0));
    }
    for (let i = 0; i < datesB.length; i += 1) {
      const aVal = mapA.get(datesB[i]);
      if (aVal !== undefined) {
        pairs.push([aVal, Number(valuesB[i] ?? 0)]);
      }
    }
  } else {
    const len = Math.min(valuesA.length, valuesB.length);
    const offsetA = valuesA.length - len;
    const offsetB = valuesB.length - len;
    for (let i = 0; i < len; i += 1) {
      pairs.push([Number(valuesA[offsetA + i] ?? 0), Number(valuesB[offsetB + i] ?? 0)]);
    }
  }

  const recent = pairs.slice(-30);
  const n = recent.length;
  if (n < 7) return null;

  let sumX = 0;
  let sumY = 0;
  for (const [x, y] of recent) {
    sumX += x;
    sumY += y;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const [x, y] of recent) {
    const dx = x - meanX;
    const dy = y - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  if (sxx <= 0 || syy <= 0) return null;
  return Math.max(0, sxy / Math.sqrt(sxx * syy));
}

export function formatRecommendationReason({
  reasonType,
  matchedGenre,
  matchedNetwork,
  similarToSeries,
  candidate,
}: {
  reasonType: RecommendationReasonType;
  matchedGenre: string | null;
  matchedNetwork: string | null;
  similarToSeries: SeriesItem | null;
  candidate: SeriesItem;
}): string {
  switch (reasonType) {
    case 'collaborative':
      return similarToSeries
        ? `Fans of ${similarToSeries.title} also track this`
        : 'Popular with similar watchlists';
    case 'trajectory':
      return similarToSeries
        ? `Tracks alongside ${similarToSeries.title}`
        : 'Matches your engagement pace';
    case 'breakout':
      return candidate.breakout_reason || 'Statistical engagement breakout';
    case 'affinity': {
      const traits = [matchedGenre, matchedNetwork].filter(Boolean);
      if (traits.length > 0) return `Matches your ${traits.join(' · ')} taste`;
      return similarToSeries ? `Similar to ${similarToSeries.title}` : 'Matches your watchlist profile';
    }
  }
}

export interface LocalRankOptions {
  seriesList: SeriesItem[];
  watchlistIds: string[];
  cooccurrenceScores?: Map<string, { rawScore: number; anchorSeriesId?: string }>;
  limit?: number;
}

/**
 * Pure deterministic hybrid ranker matching the Postgres get_for_you_recommendations scoring model.
 * Enforces the 3-show minimum gate and never returns already-watchlisted shows.
 */
export function rankRecommendations({
  seriesList,
  watchlistIds,
  cooccurrenceScores,
  limit = 12,
}: LocalRankOptions): ForYouRecommendation[] {
  const watchSet = new Set(watchlistIds);
  const watchedShows = seriesList.filter((s) => watchSet.has(s.id));
  if (watchedShows.length < MIN_WATCHLIST_FOR_RECOMMENDATIONS) return [];

  const profile = computeTasteProfile(seriesList, watchlistIds);
  const results: ForYouRecommendation[] = [];

  for (const candidate of seriesList) {
    if (watchSet.has(candidate.id)) continue;

    const score7d = getSeriesScore(candidate);
    const cfInfo = cooccurrenceScores?.get(candidate.id);
    const rawCf = Math.max(0, cfInfo?.rawScore ?? 0);
    const collabScore = rawCf > 0 ? rawCf / (rawCf + 0.75) : 0;

    if (score7d <= 0 && collabScore <= 0) continue;

    const genreShare = profile.genreShares.get(candidate.genre_group) ?? 0;
    const networkShare =
      candidate.network_group !== 'Other'
        ? profile.networkShares.get(candidate.network_group) ?? 0
        : 0;
    const affinityScore = Math.min(1, 0.7 * genreShare + 0.3 * networkShare);

    let bestCorr: number | null = null;
    let bestTrajAnchor: SeriesItem | null = null;
    for (const watched of watchedShows) {
      const corr = computeTrajectoryCorrelation(candidate, watched);
      if (corr !== null && corr > 0 && (bestCorr === null || corr > bestCorr)) {
        bestCorr = corr;
        bestTrajAnchor = watched;
      }
    }

    const scaleSim =
      score7d > 0 && profile.avgLogScore > 0
        ? 1 - Math.min(1, Math.abs(Math.log1p(score7d) - profile.avgLogScore) / Math.max(profile.avgLogScore, 1))
        : 0;
    const trajectoryScore =
      bestCorr !== null
        ? 0.75 * bestCorr + 0.25 * scaleSim
        : 0;

    const deltaPct = candidate.delta_pct !== null && candidate.delta_pct !== undefined ? Number(candidate.delta_pct) : null;
    const hasBreakout = Boolean(candidate.is_breakout);
    const breakoutScore = hasBreakout
      ? 0.65
      : deltaPct !== null && deltaPct > 0
        ? 0.4 * Math.min(1, deltaPct / 100)
        : 0;

    if (collabScore <= 0 && affinityScore <= 0 && trajectoryScore <= 0 && !hasBreakout) continue;

    const totalScore = round4(
      RECOMMENDATION_WEIGHTS.collaborative * collabScore +
        RECOMMENDATION_WEIGHTS.affinity * affinityScore +
        RECOMMENDATION_WEIGHTS.trajectory * trajectoryScore +
        RECOMMENDATION_WEIGHTS.breakout * breakoutScore,
    );

    if (totalScore <= 0) continue;

    const weightedCollab = RECOMMENDATION_WEIGHTS.collaborative * collabScore;
    const weightedAff = RECOMMENDATION_WEIGHTS.affinity * affinityScore;
    const weightedTraj = RECOMMENDATION_WEIGHTS.trajectory * trajectoryScore;
    const weightedBrk = RECOMMENDATION_WEIGHTS.breakout * breakoutScore;

    let reasonType: RecommendationReasonType = 'trajectory';
    if (collabScore > 0 && weightedCollab >= Math.max(weightedAff, weightedTraj, weightedBrk)) {
      reasonType = 'collaborative';
    } else if (bestTrajAnchor && weightedTraj >= Math.max(weightedAff, weightedBrk)) {
      reasonType = 'trajectory';
    } else if (hasBreakout && weightedBrk >= weightedAff) {
      reasonType = 'breakout';
    } else if (affinityScore > 0) {
      reasonType = 'affinity';
    } else if (hasBreakout) {
      reasonType = 'breakout';
    }

    const affinityAnchor =
      watchedShows
        .filter(
          (w) =>
            w.genre_group === candidate.genre_group ||
            (candidate.network_group !== 'Other' && w.network_group === candidate.network_group),
        )
        .sort((a, b) => {
          const scoreA =
            (a.genre_group === candidate.genre_group ? 2 : 0) +
            (candidate.network_group !== 'Other' && a.network_group === candidate.network_group ? 1 : 0);
          const scoreB =
            (b.genre_group === candidate.genre_group ? 2 : 0) +
            (candidate.network_group !== 'Other' && b.network_group === candidate.network_group ? 1 : 0);
          return scoreB - scoreA || a.title.localeCompare(b.title);
        })[0] ?? null;

    const cfAnchor = cfInfo?.anchorSeriesId
      ? watchedShows.find((w) => w.id === cfInfo.anchorSeriesId) ?? null
      : null;

    const similarToSeries =
      reasonType === 'collaborative'
        ? cfAnchor
        : reasonType === 'trajectory'
          ? bestTrajAnchor
          : affinityAnchor;

    const matchedGenre = genreShare > 0 ? candidate.genre_group : null;
    const matchedNetwork = networkShare > 0 ? candidate.network_group : null;

    results.push({
      series: candidate,
      totalScore,
      collaborativeScore: round4(collabScore),
      affinityScore: round4(affinityScore),
      trajectoryScore: round4(trajectoryScore),
      breakoutScore: round4(breakoutScore),
      matchedGenre,
      matchedNetwork,
      reasonType,
      reasonLabel: formatRecommendationReason({
        reasonType,
        matchedGenre,
        matchedNetwork,
        similarToSeries,
        candidate,
      }),
      similarToSeries,
    });
  }

  return results
    .sort(
      (a, b) =>
        b.totalScore - a.totalScore ||
        b.collaborativeScore - a.collaborativeScore ||
        b.affinityScore - a.affinityScore ||
        getSeriesScore(b.series) - getSeriesScore(a.series) ||
        a.series.title.localeCompare(b.series.title),
    )
    .slice(0, Math.max(1, limit));
}

export function hydrateRecommendations(
  rpcRows: ForYouRecommendationRow[],
  seriesList: SeriesItem[],
  watchlistIds: string[],
): ForYouRecommendation[] {
  const byId = new Map(seriesList.map((s) => [s.id, s]));
  const watchSet = new Set(watchlistIds);

  const hydrated: ForYouRecommendation[] = [];
  for (const row of rpcRows) {
    if (watchSet.has(row.series_id)) continue;
    const candidate = byId.get(row.series_id);
    if (!candidate) continue;

    const similarToSeries = row.similar_to_series_id ? byId.get(row.similar_to_series_id) ?? null : null;
    const reasonType = normalizeReasonType(row.reason_type);

    hydrated.push({
      series: candidate,
      totalScore: Number(row.total_score),
      collaborativeScore: Number(row.collaborative_score),
      affinityScore: Number(row.affinity_score),
      trajectoryScore: Number(row.trajectory_score),
      breakoutScore: Number(row.breakout_score),
      matchedGenre: row.matched_genre,
      matchedNetwork: row.matched_network,
      reasonType,
      reasonLabel: formatRecommendationReason({
        reasonType,
        matchedGenre: row.matched_genre,
        matchedNetwork: row.matched_network,
        similarToSeries,
        candidate,
      }),
      similarToSeries,
    });
  }
  return hydrated;
}

export function buildWatchedShowUpdates(
  seriesList: SeriesItem[],
  watchlistIds: string[],
): WatchedShowUpdate[] {
  const watchSet = new Set(watchlistIds);
  const updates: WatchedShowUpdate[] = [];

  for (const show of seriesList) {
    if (!watchSet.has(show.id)) continue;
    const buzzScore = getSeriesScore(show);
    const deltaPct =
      show.delta_pct !== null && show.delta_pct !== undefined ? Number(show.delta_pct) : null;
    const trend: WatchedShowUpdate['trend'] =
      deltaPct === null
        ? 'new'
        : Math.abs(deltaPct) < 0.5
          ? 'steady'
          : deltaPct > 0
            ? 'up'
            : 'down';

    const events = show.events ?? [];
    const latestEvent =
      events.length > 0
        ? [...events].sort((a, b) => b.event_date.localeCompare(a.event_date))[0]
        : null;

    updates.push({
      series: show,
      rank: show.rank ?? null,
      buzzScore,
      deltaPct,
      trend,
      isBreakout: Boolean(show.is_breakout),
      breakoutReason: show.breakout_reason,
      latestEvent,
    });
  }

  return updates.sort(
    (a, b) =>
      Number(b.isBreakout) - Number(a.isBreakout) ||
      b.buzzScore - a.buzzScore ||
      a.series.title.localeCompare(b.series.title),
  );
}

export function buildBreakoutAlerts(
  seriesList: SeriesItem[],
  watchlistIds: string[],
  recommendations: ForYouRecommendation[],
): BreakoutAlert[] {
  const watchSet = new Set(watchlistIds);
  const recSet = new Set(recommendations.map((r) => r.series.id));
  const profile = computeTasteProfile(seriesList, watchlistIds);

  const alerts: BreakoutAlert[] = [];
  for (const show of seriesList) {
    if (!show.is_breakout) continue;
    const isWatchlisted = watchSet.has(show.id);
    const matchesGenre = profile.genreShares.has(show.genre_group);
    const matchesNetwork =
      show.network_group !== 'Other' && profile.networkShares.has(show.network_group);
    const matchesTaste = matchesGenre || matchesNetwork || recSet.has(show.id);

    if (!isWatchlisted && !matchesTaste) continue;

    alerts.push({
      series: show,
      reason: show.breakout_reason || 'Recent statistical engagement surge',
      isWatchlisted,
      matchesTaste,
      badgeLabel: isWatchlisted ? 'On your watchlist' : 'Matches your taste',
    });
  }

  return alerts.sort(
    (a, b) =>
      Number(b.isWatchlisted) - Number(a.isWatchlisted) ||
      Number(b.series.delta_pct ?? 0) - Number(a.series.delta_pct ?? 0) ||
      a.series.title.localeCompare(b.series.title),
  );
}

export async function fetchForYouRecommendations(limit = 12): Promise<ForYouRecommendationRow[]> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Personalized recommendations require a live database connection.');
  }
  const { data, error } = await supabase.rpc('get_for_you_recommendations', { p_limit: limit });
  if (error) {
    throw new Error(error.message || 'Could not load personalized recommendations.');
  }
  return (data ?? []).map((row) => ({
    series_id: row.series_id,
    total_score: Number(row.total_score),
    collaborative_score: Number(row.collaborative_score),
    affinity_score: Number(row.affinity_score),
    trajectory_score: Number(row.trajectory_score),
    breakout_score: Number(row.breakout_score),
    matched_genre: row.matched_genre ?? null,
    matched_network: row.matched_network ?? null,
    reason_type: normalizeReasonType(row.reason_type),
    similar_to_series_id: row.similar_to_series_id ?? null,
  }));
}
