import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { SeriesItem } from '../lib/supabase';
import { MarkdownArticleBody } from '../components/MarkdownArticleBody';
import { ArticlesIndexView } from '../components/ArticlesIndexView';
import { ArticleDetailView } from '../components/ArticleDetailView';

vi.mock('../lib/supabase', () => ({ isSupabaseConfigured: false, supabase: null }));
vi.mock('../lib/auth', () => ({
  useAuth: () => ({
    user: null,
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

const sampleShows: SeriesItem[] = [
  {
    id: '00000000-0000-4000-8000-000000000001',
    tmdb_id: 95396,
    slug: 'severance',
    title: 'Severance',
    network: 'Apple TV+',
    network_group: 'Apple TV+',
    genre_group: 'Drama & Sci-Fi',
    release_years: '2022–present',
    chart_color: '#A34B25',
    wiki_slug: 'Severance_(TV_series)',
    reddit_query: 'Severance',
    buzz_score: 485000,
    current_7d_score: 485000,
    previous_7d_score: 400000,
    delta_pct: 21.3,
    rank: 1,
    updated_at: null,
    daily_series: [350000, 380000, 410000, 430000, 450000, 470000, 485000],
    daily_dates: [
      '2026-11-12',
      '2026-11-13',
      '2026-11-14',
      '2026-11-15',
      '2026-11-16',
      '2026-11-17',
      '2026-11-18',
    ],
    daily_ranks: [2, 2, 1, 1, 1, 1, 1],
    events: [],
    is_breakout: true,
    breakout_reason: 'Wiki surge following teaser release',
  },
  {
    id: '00000000-0000-4000-8000-000000000002',
    tmdb_id: 125988,
    slug: 'silo',
    title: 'Silo',
    network: 'Apple TV+',
    network_group: 'Apple TV+',
    genre_group: 'Drama & Sci-Fi',
    release_years: '2023–present',
    chart_color: '#5C828C',
    wiki_slug: 'Silo_(TV_series)',
    reddit_query: 'Silo',
    buzz_score: 310000,
    current_7d_score: 310000,
    previous_7d_score: 295000,
    delta_pct: 5.1,
    rank: 4,
    updated_at: null,
    daily_series: [280000, 285000, 290000, 295000, 300000, 305000, 310000],
    daily_dates: [
      '2026-11-12',
      '2026-11-13',
      '2026-11-14',
      '2026-11-15',
      '2026-11-16',
      '2026-11-17',
      '2026-11-18',
    ],
    daily_ranks: [5, 5, 4, 4, 4, 4, 4],
    events: [],
    is_breakout: false,
  },
];

describe('Editorial CMS UI & routing', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders markdown safely in JSX without executing or mounting raw HTML/JS payloads', () => {
    const { container } = render(
      <MemoryRouter>
        <MarkdownArticleBody
          seriesList={sampleShows}
          markdown={`
<script>window.__xss = true;</script>
<img src="x" onerror="alert(1)" />

Unsafe [click me](javascript:alert(1)) and safe [Severance](/show/severance) and [External](https://example.test/docs).

::show[severance]
`}
        />
      </MemoryRouter>
    );

    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img[onerror]')).toBeNull();
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(screen.getByText(/<script>window\.__xss = true;<\/script>/)).toBeInTheDocument();
    const severanceLinks = screen.getAllByRole('link', { name: 'Severance' });
    expect(severanceLinks.length).toBeGreaterThanOrEqual(2);
    for (const link of severanceLinks) {
      expect(link).toHaveAttribute('href', '/show/severance');
    }
    expect(screen.getByRole('link', { name: 'External' })).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByTestId('editorial-sparkline-severance')).toBeInTheDocument();
  });

  it('filters articles on /articles and updates document metadata', () => {
    render(
      <MemoryRouter initialEntries={['/articles']}>
        <ArticlesIndexView seriesList={sampleShows} />
      </MemoryRouter>
    );

    expect(document.title).toContain('Editorial');
    expect(screen.getByRole('heading', { name: 'TV Arena Editorial', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Editorial RSS' })).toHaveAttribute('href', '/articles.xml');

    const searchInput = screen.getByPlaceholderText(/Search articles/i);
    fireEvent.change(searchInput, { target: { value: 'Game Adaptations' } });
    expect(screen.getByText(/Prestige Game Adaptations/i)).toBeInTheDocument();
    expect(screen.queryByText(/Why Prestige Sci-Fi Holds/i)).not.toBeInTheDocument();
  });

  it('renders article detail with live sparklines, interactive timeframe/metric toggles, arena card, and OG meta tags', () => {
    const { unmount } = render(
      <MemoryRouter initialEntries={['/articles/prestige-sci-fi-sustained-engagement']}>
        <Routes>
          <Route path="/articles/:slug" element={<ArticleDetailView seriesList={sampleShows} />} />
        </Routes>
      </MemoryRouter>
    );

    expect(
      screen.getByRole('heading', {
        name: /Why Prestige Sci-Fi Holds Multi-Week Engagement/i,
        level: 1,
      })
    ).toBeInTheDocument();
    expect(document.querySelector('meta[property="og:type"]')).toHaveAttribute('content', 'article');
    expect(document.querySelector('meta[property="og:image"]')?.getAttribute('content')).toContain(
      '/og/articles/prestige-sci-fi-sustained-engagement'
    );

    expect(screen.getByTestId('editorial-show-card-severance')).toBeInTheDocument();
    expect(screen.getByTestId('editorial-trajectory-card')).toBeInTheDocument();
    expect(screen.getByTestId('editorial-arena-card-severance-silo')).toBeInTheDocument();

    // Interactive sparkline & trajectory toggles
    const btn7d = screen.getAllByRole('button', { name: '7D' })[0];
    fireEvent.click(btn7d);
    expect(btn7d).toHaveAttribute('aria-pressed', 'true');

    const rankBtn = screen.getByRole('button', { name: 'rank' });
    fireEvent.click(rankBtn);
    expect(rankBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Rank scale: #1/i)).toBeInTheDocument();

    unmount();
  });

  it('renders /articles and /editorial redirects cleanly in App even when Supabase and snapshot are unavailable', async () => {
    const { default: App } = await import('../App');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Not found', { status: 404 })));

    render(
      <MemoryRouter initialEntries={['/editorial/prestige-sci-fi-sustained-engagement']}>
        <App />
      </MemoryRouter>
    );

    expect(
      await screen.findByRole('heading', {
        name: /Why Prestige Sci-Fi Holds Multi-Week Engagement/i,
        level: 1,
      })
    ).toBeInTheDocument();
    expect(
      screen.getAllByText(/Live telemetry is unavailable because no database or snapshot data is currently loaded/i).length
    ).toBeGreaterThanOrEqual(1);
  });
});
