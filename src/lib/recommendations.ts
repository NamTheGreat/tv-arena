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

function computeCorrelationFromMaps(
  seriesA: SeriesItem,
  seriesB: SeriesItem,
  mapA: Map<string, number> | null,
  mapB: Map<string, number> | null,
): number | null {
  const valuesA = seriesA.daily_series || [];
  const valuesB = seriesB.daily_series || [];
  const datesB = seriesB.daily_dates || [];

  let xs: number[] = [];
  let ys: number[] = [];
  if (mapA && mapB) {
    // Iterate shorter side's dates and match in O(D) with zero inner Map allocation
    const baseDates = seriesB.daily_dates!.length <= seriesA.daily_dates!.length ? datesB : seriesA.daily_dates!;
    const aVals = mapA;
    const bVals = mapB;
    for (let i = 0; i < baseDates.length; i++) {
      const d = baseDates[i];
      const av = aVals.get(d);
      if (av === undefined) continue;
      const bv = bVals.get(d);
      if (bv === undefined) continue;
      xs.push(av);
      ys.push(bv);
    }
  } else {
    const len = Math.min(valuesA.length, valuesB.length);
    const offsetA = valuesA.length - len;
    const offsetB = valuesB.length - len;
    xs = new Array<number>(len);
    ys = new Array<number>(len);
    for (let i = 0; i < len; i += 1) {
      xs[i] = Number(valuesA[offsetA + i] ?? 0);
      ys[i] = Number(valuesB[offsetB + i] ?? 0);
    }
  }

  const total = xs.length;
  if (total < 7) return null;
  const start = total > 30 ? total - 30 : 0;
  const n = total - start;

  let sumX = 0;
  let sumY = 0;
  for (let i = start; i < total; i++) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = start; i < total; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  if (sxx <= 0 || syy <= 0) return null;
  return Math.max(0, sxy / Math.sqrt(sxx * syy));
}

function buildDateValueMap(show: SeriesItem): Map<string, number> | null {
  const values = show.daily_series || [];
  const dates = show.daily_dates || [];
  if (dates.length !== values.length || dates.length === 0) return null;
  const map = new Map<string, number>();
  for (let i = 0; i < dates.length; i += 1) {
    map.set(dates[i], Number(values[i] ?? 0));
  }
  return map;
}

/**
 * Computes positive Pearson correlation (>= 0) between two shows' trailing daily engagement curves.
 * Aligns on daily_dates when both series carry date labels; requires >= 7 overlapping days with variance.
 */
export function computeTrajectoryCorrelation(seriesA: SeriesItem, seriesB: SeriesItem): number | null {
  const mapA = buildDateValueMap(seriesA);
  const mapB = mapA ? buildDateValueMap(seriesB) : null;
  return computeCorrelationFromMaps(seriesA, seriesB, mapA, mapB);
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
  const watchedShows: SeriesItem[] = [];
  const genreCounts = new Map<string, number>();
  const networkCounts = new Map<string, number>();
  let logSum = 0;
  let positiveCount = 0;

  for (let i = 0; i < seriesList.length; i++) {
    const s = seriesList[i];
    if (!watchSet.has(s.id)) continue;
    watchedShows.push(s);
    if (s.genre_group) {
      genreCounts.set(s.genre_group, (genreCounts.get(s.genre_group) ?? 0) + 1);
    }
    if (s.network_group && s.network_group !== 'Other') {
      networkCounts.set(s.network_group, (networkCounts.get(s.network_group) ?? 0) + 1);
    }
    const score = getSeriesScore(s);
    if (score > 0) {
      logSum += Math.log1p(score);
      positiveCount += 1;
    }
  }
  if (watchedShows.length < MIN_WATCHLIST_FOR_RECOMMENDATIONS) return [];

  const totalWatched = watchedShows.length || 1;
  const genreShares = new Map<string, number>();
  for (const [k, count] of genreCounts) genreShares.set(k, count / totalWatched);
  const networkShares = new Map<string, number>();
  for (const [k, count] of networkCounts) networkShares.set(k, count / totalWatched);
  const avgLogScore = positiveCount > 0 ? logSum / positiveCount : 0;

  // Precompute watched date->value maps and ID lookup once (avoids N*W Map allocations)
  const watchedMaps = watchedShows.map(buildDateValueMap);
  const watchedById = new Map(watchedShows.map((w) => [w.id, w]));
  const results: ForYouRecommendation[] = [];

  for (const candidate of seriesList) {
    if (watchSet.has(candidate.id)) continue;

    const score7d = getSeriesScore(candidate);
    const cfInfo = cooccurrenceScores?.get(candidate.id);
    const rawCf = Math.max(0, cfInfo?.rawScore ?? 0);
    const collabScore = rawCf > 0 ? rawCf / (rawCf + 0.75) : 0;

    if (score7d <= 0 && collabScore <= 0) continue;

    const genreShare = genreShares.get(candidate.genre_group) ?? 0;
    const networkShare =
      candidate.network_group !== 'Other'
        ? networkShares.get(candidate.network_group) ?? 0
        : 0;
    const affinityScore = Math.min(1, 0.7 * genreShare + 0.3 * networkShare);

    const candidateMap = buildDateValueMap(candidate);
    let bestCorr: number | null = null;
    let bestTrajAnchor: SeriesItem | null = null;
    for (let wIdx = 0; wIdx < watchedShows.length; wIdx++) {
      const watched = watchedShows[wIdx];
      const corr = computeCorrelationFromMaps(candidate, watched, candidateMap, watchedMaps[wIdx]);
      if (corr !== null && corr > 0 && (bestCorr === null || corr > bestCorr)) {
        bestCorr = corr;
        bestTrajAnchor = watched;
      }
    }

    const scaleSim =
      score7d > 0 && avgLogScore > 0
        ? 1 - Math.min(1, Math.abs(Math.log1p(score7d) - avgLogScore) / Math.max(avgLogScore, 1))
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

    let similarToSeries: SeriesItem | null = null;
    if (reasonType === 'collaborative') {
      similarToSeries = cfInfo?.anchorSeriesId ? watchedById.get(cfInfo.anchorSeriesId) ?? null : null;
    } else if (reasonType === 'trajectory') {
      similarToSeries = bestTrajAnchor;
    } else {
      // Single O(W) scan for best affinity anchor (avoids filter + sort allocation per candidate)
      let bestScore = 0;
      const matchNet = candidate.network_group !== 'Other';
      for (let wIdx = 0; wIdx < watchedShows.length; wIdx++) {
        const w = watchedShows[wIdx];
        const s =
          (w.genre_group === candidate.genre_group ? 2 : 0) +
          (matchNet && w.network_group === candidate.network_group ? 1 : 0);
        if (s > 0 && (s > bestScore || (s === bestScore && similarToSeries && w.title.localeCompare(similarToSeries.title) < 0))) {
          bestScore = s;
          similarToSeries = w;
        }
      }
    }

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
    let latestEvent: SeriesEvent | null = null;
    for (let e = 0; e < events.length; e++) {
      const ev = events[e];
      if (!latestEvent || ev.event_date > latestEvent.event_date) {
        latestEvent = ev;
      }
    }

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
