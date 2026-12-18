import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthModal } from '../components/AuthModal';
import { GameOverModal } from '../components/GameOverModal';
import { LearnToPlayModal } from '../components/LearnToPlayModal';
import { MethodologyModal } from '../components/MethodologyModal';
import { buildArenaOgHtml, escapeHtml, isValidSlug } from '../../functions/_shared/arenaShare';

const ogImageCalls: string[] = [];
vi.mock('workers-og', () => ({
  ImageResponse: class MockImageResponse extends Response {
    constructor(html: string, init?: ResponseInit) {
      ogImageCalls.push(html);
      super(html, init);
    }
  },
}));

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

const sampleSnapshot = {
  generated_at: new Date().toISOString(),
  series: [
    {
      id: 'series-1',
      tmdb_id: 1,
      slug: 'show-one',
      title: 'Show One',
      network: 'HBO',
      network_group: 'HBO',
      genre_group: 'Drama',
      release_years: '2024–present',
      chart_color: '#C66A3D',
      wiki_slug: 'Show_One',
      reddit_query: 'Show One',
      buzz_score: 500,
      current_7d_score: 500,
      previous_7d_score: 400,
      delta_pct: 25,
      rank: 1,
      updated_at: null,
      daily_series: [400, 500],
      daily_dates: ['2026-11-03', '2026-11-04'],
      events: [],
      is_breakout: false,
    },
    {
      id: 'series-2',
      tmdb_id: 2,
      slug: 'show-two',
      title: 'Show Two',
      network: 'Netflix',
      network_group: 'Netflix',
      genre_group: 'Sci-Fi',
      release_years: '2023–present',
      chart_color: '#5C828C',
      wiki_slug: 'Show_Two',
      reddit_query: 'Show Two',
      buzz_score: 300,
      current_7d_score: 300,
      previous_7d_score: 250,
      delta_pct: 20,
      rank: 2,
      updated_at: null,
      daily_series: [250, 300],
      daily_dates: ['2026-11-03', '2026-11-04'],
      events: [],
      is_breakout: false,
    },
  ],
};

describe('App sweep regressions', () => {
  afterEach(() => {
    cleanup();
    ogImageCalls.length = 0;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('starts in Daily Challenge mode when visiting /guess/daily directly', async () => {
    const { default: App } = await import('../App');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(sampleSnapshot), { status: 200 })));

    render(
      <MemoryRouter initialEntries={['/guess/daily']}>
        <App />
      </MemoryRouter>
    );

    const dailyButton = await screen.findByRole('button', { name: /Daily Run/i });
    expect(dailyButton).toHaveClass('text-arena-terracotta');
  });

  it('renders Page Not Found instead of blank root on invalid /daily/* subpaths', async () => {
    const { default: App } = await import('../App');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(sampleSnapshot), { status: 200 })));

    render(
      <MemoryRouter initialEntries={['/daily/1/extra']}>
        <App />
      </MemoryRouter>
    );

    expect(await screen.findByText('Page Not Found')).toBeInTheDocument();
  });

  it('closes modals on Escape key and avoids nested <main> landmarks', () => {
    const onAuthClose = vi.fn();
    const onLearnClose = vi.fn();
    const onMethodologyClose = vi.fn();
    const onGameOverClose = vi.fn();

    const { container } = render(
      <>
        <AuthModal isOpen onClose={onAuthClose} />
        <LearnToPlayModal isOpen onClose={onLearnClose} />
        <MethodologyModal isOpen onClose={onMethodologyClose} />
        <GameOverModal
          isOpen
          streak={3}
          bestStreak={5}
          knownTitle="Show A"
          challengerTitle="Show B"
          onPlayAgain={vi.fn()}
          onClose={onGameOverClose}
        />
      </>
    );

    expect(container.querySelectorAll('main')).toHaveLength(0);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onAuthClose).toHaveBeenCalledWith('dismiss');
    expect(onLearnClose).toHaveBeenCalledTimes(1);
    expect(onMethodologyClose).toHaveBeenCalledTimes(1);
    expect(onGameOverClose).toHaveBeenCalledTimes(1);
  });

  it('escapes HTML in OG battle cards and clears content-length in arena/daily pages functions', async () => {
    const ogHtml = buildArenaOgHtml({
      titleA: '<script>alert(1)</script>',
      titleB: 'R & D',
      scoreA: 1000,
      scoreB: 500,
    });
    expect(ogHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(ogHtml).not.toContain('<script>alert(1)</script>');
    expect(escapeHtml(`"a'&<>`)).toBe('&quot;a&#39;&amp;&lt;&gt;');
    expect(isValidSlug('the-last-of-us')).toBe(true);
    expect(isValidSlug('bad/slug')).toBe(false);

    const ogFnPath = '../../functions/og/[a]/[b]';
    const arenaFnPath = '../../functions/arena/[a]/[b]';
    const dailyFnPath = '../../functions/daily/[n]';
    const [{ onRequest: ogArenaOnRequest }, { onRequest: arenaOnRequest }, { onRequest: dailyOnRequest }] = await Promise.all([
      import(/* @vite-ignore */ ogFnPath),
      import(/* @vite-ignore */ arenaFnPath),
      import(/* @vite-ignore */ dailyFnPath),
    ]);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify([
          { slug: 'alpha-show', title: '<img src=x onerror=alert(1)>', current_7d_score: 1000 },
          { slug: 'beta-show', title: 'R & D', current_7d_score: 500 },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    await ogArenaOnRequest({
      params: { a: 'alpha-show', b: 'beta-show' },
      env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'anon' },
    });

    expect(ogImageCalls[0]).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(ogImageCalls[0]).not.toContain('<img src=x');

    const arenaRes = await arenaOnRequest({
      request: new Request('https://tv-arena.pages.dev/arena/show-1/show-2'),
      params: { a: 'show-1', b: 'show-2' },
      env: {
        ASSETS: {
          fetch: async () =>
            new Response('<html><head><title>App</title></head><body></body></html>', {
              status: 200,
              headers: { 'content-length': '58' },
            }),
        },
      },
    });
    expect(arenaRes.headers.has('content-length')).toBe(false);

    const daily404Res = await dailyOnRequest({
      request: new Request('https://tv-arena.pages.dev/daily/1'),
      params: { n: '1' },
      env: {
        ASSETS: {
          fetch: async () => new Response('<html><body>SPA</body></html>', { status: 200 }),
        },
      },
    });
    expect(daily404Res.status).toBe(404);
    expect(daily404Res.headers.get('content-type')).toContain('text/html');
    expect(await daily404Res.text()).toContain('SPA');
  });
});
