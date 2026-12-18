import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SeriesItem } from '../lib/supabase';
import {
  buildBreakoutAlerts,
  buildWatchedShowUpdates,
  computeTasteProfile,
  computeTrajectoryCorrelation,
  fetchForYouRecommendations,
  getForYouUnlockProgress,
  hydrateRecommendations,
  rankRecommendations,
} from '../lib/recommendations';

const mocks = vi.hoisted(() => ({
  user: null as null | { id: string; email?: string },
  rpc: vi.fn(),
  supabaseConfigured: true,
}));

vi.mock('../lib/auth', () => ({
  useAuth: () => ({
    user: mocks.user,
    session: null,
    loading: false,
    passwordRecovery: false,
    signIn: vi.fn(),
    signUp: vi.fn(),
    resetPassword: vi.fn(),
    updatePassword: vi.fn(),
    clearPasswordRecovery: vi.fn(),
    signOut: vi.fn(),
  }),
}));

vi.mock('../lib/supabase', async (orig) => {
  const actual = await orig<typeof import('../lib/supabase')>();
  return {
    ...actual,
    get isSupabaseConfigured() {
      return mocks.supabaseConfigured;
    },
    supabase: {
      rpc: mocks.rpc,
      from: vi.fn(),
    },
  };
});

import { ForYouView } from '../components/ForYouView';

function makeShow(over: Partial<SeriesItem> & { id: string; title: string }): SeriesItem {
  const { id, title, ...rest } = over;
  const slug = rest.slug ?? title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return {
    id,
    tmdb_id: 1,
    slug,
    title,
    network: 'Apple TV+',
    network_group: 'Apple TV+',
    genre_group: 'Drama & Sci-Fi',
    release_years: '2024–2025',
    chart_color: '#C66A3D',
    wiki_slug: slug,
    reddit_query: title,
    buzz_score: 1000,
    current_7d_score: 1000,
    previous_7d_score: 900,
    delta_pct: 11.1,
    rank: 1,
    updated_at: null,
    daily_series: [100, 100, 100, 100, 100, 100, 100],
    daily_dates: [
      '2026-11-01',
      '2026-11-02',
      '2026-11-03',
      '2026-11-04',
      '2026-11-05',
      '2026-11-06',
      '2026-11-07',
    ],
    events: [],
    is_breakout: false,
    breakout_reason: undefined,
    ...rest,
  };
}

const catalog: SeriesItem[] = [
  makeShow({
    id: 'w1',
    title: 'Severance',
    rank: 1,
    daily_series: [100, 200, 300, 400, 500, 600, 700, 800],
    daily_dates: ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08'],
    is_breakout: true,
    breakout_reason: 'Wikipedia traffic surge (+140% vs 14-day avg)',
    events: [{ series_id: 'w1', event_date: '2026-11-06', kind: 'season_premiere', label: 'Season 2 Premiere' }],
  }),
  makeShow({ id: 'w2', title: 'Silo', rank: 2, delta_pct: 0.2 }),
  makeShow({ id: 'w3', title: 'Dark Matter', rank: 3, delta_pct: -4.5 }),
  makeShow({
    id: 'c-cf',
    title: 'The Bear',
    network: 'FX / Hulu',
    network_group: 'FX / Hulu',
    genre_group: 'Comedy & Drama',
    rank: 4,
    delta_pct: 3.0,
  }),
  makeShow({
    id: 'c-aff',
    title: 'Foundation',
    network: 'Apple TV+',
    network_group: 'Apple TV+',
    genre_group: 'Drama & Sci-Fi',
    rank: 5,
    delta_pct: 5.0,
  }),
  makeShow({
    id: 'c-traj',
    title: 'Fallout',
    network: 'Prime Video',
    network_group: 'Prime Video',
    genre_group: 'Action',
    rank: 6,
    delta_pct: 2.0,
    daily_series: [50, 100, 150, 200, 250, 300, 350, 400],
    daily_dates: ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08'],
  }),
  makeShow({
    id: 'c-brk',
    title: 'The White Lotus',
    network: 'HBO',
    network_group: 'HBO',
    genre_group: 'Drama',
    rank: 7,
    delta_pct: 42.0,
    is_breakout: true,
    breakout_reason: 'Reddit discussion surge (+210% vs 14-day avg)',
  }),
  makeShow({
    id: 'c-unrel',
    title: 'Unrelated Sitcom',
    network: 'FX / Hulu',
    network_group: 'FX / Hulu',
    genre_group: 'Comedy & Drama',
    rank: 8,
    delta_pct: 3.0,
  }),
];

describe('recommendation engine helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.supabaseConfigured = true;
  });

  afterEach(() => {
    cleanup();
  });

  it('requires at least 3 watchlisted shows to unlock recommendations', () => {
    expect(getForYouUnlockProgress(0)).toEqual({ unlocked: false, current: 0, required: 3, remaining: 3 });
    expect(getForYouUnlockProgress(2)).toEqual({ unlocked: false, current: 2, required: 3, remaining: 1 });
    expect(getForYouUnlockProgress(3)).toEqual({ unlocked: true, current: 3, required: 3, remaining: 0 });

    expect(rankRecommendations({ seriesList: catalog, watchlistIds: ['w1', 'w2'] })).toEqual([]);
  });

  it('never recommends already-watchlisted shows and weights collaborative filtering highest', () => {
    const cooccurrence = new Map([
      ['c-cf', { rawScore: 1.6, anchorSeriesId: 'w1' }],
      ['w1', { rawScore: 99, anchorSeriesId: 'w2' }],
    ]);

    const ranked = rankRecommendations({
      seriesList: catalog,
      watchlistIds: ['w1', 'w2', 'w3'],
      cooccurrenceScores: cooccurrence,
    });

    const ids = ranked.map((r) => r.series.id);
    expect(ids).not.toContain('w1');
    expect(ids).not.toContain('w2');
    expect(ids).not.toContain('w3');

    const cfRec = ranked.find((r) => r.series.id === 'c-cf')!;
    const unrelRec = ranked.find((r) => r.series.id === 'c-unrel');
    expect(unrelRec).toBeUndefined();
    expect(cfRec.collaborativeScore).toBeGreaterThan(0);
    expect(cfRec.reasonType).toBe('collaborative');
    expect(cfRec.reasonLabel).toBe('Fans of Severance also track this');
    expect(cfRec.totalScore).toBeGreaterThan(0);

    const affRec = ranked.find((r) => r.series.id === 'c-aff')!;
    expect(affRec.affinityScore).toBe(1);
    expect(affRec.matchedGenre).toBe('Drama & Sci-Fi');
    expect(affRec.matchedNetwork).toBe('Apple TV+');
  });

  it('ignores generic Other networks when computing taste profile affinity', () => {
    const otherShows = [
      makeShow({ id: 'o1', title: 'Other 1', network: 'Local', network_group: 'Other', genre_group: 'Drama' }),
      makeShow({ id: 'o2', title: 'Other 2', network: 'Local', network_group: 'Other', genre_group: 'Drama' }),
      makeShow({ id: 'o3', title: 'Other 3', network: 'Local', network_group: 'Other', genre_group: 'Drama' }),
      makeShow({ id: 'o4', title: 'Other Match', network: 'Local', network_group: 'Other', genre_group: 'Drama' }),
      makeShow({ id: 'o5', title: 'Other Unrelated', network: 'Local', network_group: 'Other', genre_group: 'Comedy' }),
    ];

    const profile = computeTasteProfile(otherShows, ['o1', 'o2', 'o3']);
    expect(profile.topNetworks).toEqual([]);
    const ranked = rankRecommendations({ seriesList: otherShows, watchlistIds: ['o1', 'o2', 'o3'] });
    expect(ranked.map((r) => r.series.id)).toEqual(['o4']);
    expect(ranked[0].affinityScore).toBeCloseTo(0.7, 4);
    expect(ranked[0].matchedNetwork).toBeNull();
  });

  it('computes trajectory correlation over >= 7 overlapping days and clamps negative values', () => {
    const a = makeShow({
      id: 'a',
      title: 'A',
      daily_dates: ['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7'],
      daily_series: [10, 20, 30, 40, 50, 60, 70],
    });
    const bPos = makeShow({
      id: 'b',
      title: 'B',
      daily_dates: ['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7'],
      daily_series: [5, 10, 15, 20, 25, 30, 35],
    });
    const bNeg = makeShow({
      id: 'c',
      title: 'C',
      daily_dates: ['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7'],
      daily_series: [70, 60, 50, 40, 30, 20, 10],
    });
    const shortOverlap = makeShow({
      id: 'd',
      title: 'D',
      daily_dates: ['d1', 'd2', 'd3', 'd4', 'd5', 'd6'],
      daily_series: [1, 2, 3, 4, 5, 6],
    });

    expect(computeTrajectoryCorrelation(a, bPos)).toBeCloseTo(1, 6);
    expect(computeTrajectoryCorrelation(a, bNeg)).toBe(0);
    expect(computeTrajectoryCorrelation(a, shortOverlap)).toBeNull();
  });

  it('filters already-watchlisted IDs during RPC hydration and rejects RPC errors without dummy data', async () => {
    const hydrated = hydrateRecommendations(
      [
        {
          series_id: 'w1',
          total_score: 0.99,
          collaborative_score: 1,
          affinity_score: 1,
          trajectory_score: 1,
          breakout_score: 1,
          matched_genre: 'Drama & Sci-Fi',
          matched_network: 'Apple TV+',
          reason_type: 'collaborative',
          similar_to_series_id: 'w2',
        },
        {
          series_id: 'c-traj',
          total_score: 0.65,
          collaborative_score: 0,
          affinity_score: 0,
          trajectory_score: 0.95,
          breakout_score: 0.1,
          matched_genre: null,
          matched_network: null,
          reason_type: 'trajectory',
          similar_to_series_id: 'w1',
        },
      ],
      catalog,
      ['w1', 'w2', 'w3'],
    );
    expect(hydrated.map((h) => h.series.id)).toEqual(['c-traj']);
    expect(hydrated[0].reasonLabel).toBe('Tracks alongside Severance');

    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'permission denied' } });
    await expect(fetchForYouRecommendations()).rejects.toThrow('permission denied');

    mocks.supabaseConfigured = false;
    await expect(fetchForYouRecommendations()).rejects.toThrow(/live database connection/);
  });

  it('builds watched show updates and prioritized breakout alerts', () => {
    const updates = buildWatchedShowUpdates(catalog, ['w1', 'w2', 'w3']);
    expect(updates.map((u) => u.series.id)).toEqual(['w1', 'w3', 'w2']);
    expect(updates[0].isBreakout).toBe(true);
    expect(updates[0].latestEvent?.label).toBe('Season 2 Premiere');
    expect(updates[1].trend).toBe('down');
    expect(updates[2].trend).toBe('steady');

    const recs = hydrateRecommendations(
      [
        {
          series_id: 'c-brk',
          total_score: 0.5,
          collaborative_score: 0.3,
          affinity_score: 0,
          trajectory_score: 0,
          breakout_score: 0.9,
          matched_genre: null,
          matched_network: null,
          reason_type: 'breakout',
          similar_to_series_id: null,
        },
      ],
      catalog,
      ['w1', 'w2', 'w3'],
    );

    const alerts = buildBreakoutAlerts(catalog, ['w1', 'w2', 'w3'], recs);
    expect(alerts.map((a) => ({ id: a.series.id, badge: a.badgeLabel }))).toEqual([
      { id: 'w1', badge: 'On your watchlist' },
      { id: 'c-brk', badge: 'Matches your taste' },
    ]);
  });
});

describe('ForYouView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = null;
    mocks.supabaseConfigured = true;
  });

  afterEach(() => {
    cleanup();
  });

  it('renders clean signed-out state without calling recommendations RPC', () => {
    const onOpenAuth = vi.fn();
    render(
      <MemoryRouter>
        <ForYouView
          seriesList={catalog}
          watchlistIds={[]}
          pendingWatchlistIds={[]}
          watchlistLoading={false}
          watchlistError={null}
          onToggleWatchlist={vi.fn()}
          onOpenAuth={onOpenAuth}
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: 'For You', level: 1 })).toBeInTheDocument();
    expect(screen.getByText(/star at least 3 shows/i)).toBeInTheDocument();
    expect(mocks.rpc).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(onOpenAuth).toHaveBeenCalled();
  });

  it('renders 0-starred signed-in empty onboarding state', () => {
    mocks.user = { id: 'user-1', email: 'fan@example.com' };
    render(
      <MemoryRouter>
        <ForYouView
          seriesList={catalog}
          watchlistIds={[]}
          pendingWatchlistIds={[]}
          watchlistLoading={false}
          watchlistError={null}
          onToggleWatchlist={vi.fn()}
          onOpenAuth={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('0 of 3 starred')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Star at least 3 shows to unlock personalized recommendations, watched show updates, and breakout alerts.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('shows progress and quick-star actions when signed-in user has fewer than 3 shows', () => {
    mocks.user = { id: 'user-1', email: 'fan@example.com' };
    const onToggleWatchlist = vi.fn();

    render(
      <MemoryRouter>
        <ForYouView
          seriesList={catalog}
          watchlistIds={['w1', 'w2']}
          pendingWatchlistIds={[]}
          watchlistLoading={false}
          watchlistError={null}
          onToggleWatchlist={onToggleWatchlist}
          onOpenAuth={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('2 of 3 starred')).toBeInTheDocument();
    expect(screen.getByText('Star 1 more show to unlock personalized recommendations.')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2');
    expect(mocks.rpc).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Add Dark Matter to watchlist' }));
    expect(onToggleWatchlist).toHaveBeenCalledWith('w3');
  });

  it('surfaces watchlist errors honestly without masking them as empty onboarding', () => {
    mocks.user = { id: 'user-1' };
    render(
      <MemoryRouter>
        <ForYouView
          seriesList={catalog}
          watchlistIds={[]}
          pendingWatchlistIds={[]}
          watchlistLoading={false}
          watchlistError="Could not load your watchlist."
          onToggleWatchlist={vi.fn()}
          onOpenAuth={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Could not load your watchlist.');
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('renders watched updates, breakout alerts, and personalized recommendations when 3+ shows are starred', async () => {
    mocks.user = { id: 'user-1' };
    const onToggleWatchlist = vi.fn();
    mocks.rpc.mockResolvedValueOnce({
      data: [
        {
          series_id: 'c-cf',
          total_score: 0.78,
          collaborative_score: 0.85,
          affinity_score: 0.2,
          trajectory_score: 0.5,
          breakout_score: 0.1,
          matched_genre: null,
          matched_network: null,
          reason_type: 'collaborative',
          similar_to_series_id: 'w1',
        },
        {
          series_id: 'c-brk',
          total_score: 0.62,
          collaborative_score: 0,
          affinity_score: 0.4,
          trajectory_score: 0.3,
          breakout_score: 0.9,
          matched_genre: null,
          matched_network: null,
          reason_type: 'breakout',
          similar_to_series_id: null,
        },
      ],
      error: null,
    });

    render(
      <MemoryRouter>
        <ForYouView
          seriesList={catalog}
          watchlistIds={['w1', 'w2', 'w3']}
          pendingWatchlistIds={[]}
          watchlistLoading={false}
          watchlistError={null}
          onToggleWatchlist={onToggleWatchlist}
          onOpenAuth={vi.fn()}
        />
      </MemoryRouter>,
    );

    await waitFor(() =>
      expect(mocks.rpc).toHaveBeenCalledWith('get_for_you_recommendations', { p_limit: 12 }),
    );

    const breakoutsSection = screen.getByRole('region', { name: 'Breakout Alerts' });
    expect(within(breakoutsSection).getByText('On your watchlist')).toBeInTheDocument();
    expect(within(breakoutsSection).getByText('Matches your taste')).toBeInTheDocument();

    const watchedSection = screen.getByRole('region', { name: 'Watched Show Updates' });
    expect(within(watchedSection).getByText('Severance')).toBeInTheDocument();
    expect(within(watchedSection).getByText(/Season 2 Premiere/)).toBeInTheDocument();

    const recsSection = screen.getByRole('region', { name: 'Recommended For You' });
    expect(await within(recsSection).findByText('The Bear')).toBeInTheDocument();
    expect(within(recsSection).getByText('Fans of Severance also track this')).toBeInTheDocument();
    expect(within(recsSection).getByText('78% match')).toBeInTheDocument();

    fireEvent.click(within(recsSection).getByRole('button', { name: 'Add The Bear to watchlist' }));
    expect(onToggleWatchlist).toHaveBeenCalledWith('c-cf');
  });

  it('shows an error alert and supports retry when recommendations RPC fails', async () => {
    mocks.user = { id: 'user-1' };
    mocks.rpc
      .mockResolvedValueOnce({ data: null, error: { message: 'RPC unavailable' } })
      .mockResolvedValueOnce({ data: [], error: null });

    render(
      <MemoryRouter>
        <ForYouView
          seriesList={catalog}
          watchlistIds={['w1', 'w2', 'w3']}
          pendingWatchlistIds={[]}
          watchlistLoading={false}
          watchlistError={null}
          onToggleWatchlist={vi.fn()}
          onOpenAuth={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('RPC unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(/No new eligible recommendations right now/i)).toBeInTheDocument();
  });
});
