import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mockSupabase, shows } from './helpers';

const editorialShows = [
  ...shows,
  {
    id: '00000000-0000-4000-8000-000000000101',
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
    daily_dates: Array.from({ length: 7 }, (_, day) => `2026-11-${String(day + 12).padStart(2, '0')}`),
  },
  {
    id: '00000000-0000-4000-8000-000000000102',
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
    daily_dates: Array.from({ length: 7 }, (_, day) => `2026-11-${String(day + 12).padStart(2, '0')}`),
  },
];

async function mockEditorialSupabase(page: Page) {
  await mockSupabase(page);
  await page.route('https://test.supabase.co/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/series_leaderboard')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(editorialShows),
      });
      return;
    }
    if (url.pathname.endsWith('/series_recent_telemetry')) {
      const payload = editorialShows.map((show, idx) => ({
        series_id: show.id,
        daily_series: Array.from({ length: 7 }, (_, day) => show.buzz_score - (6 - day) * (1000 + idx * 100)),
        daily_dates: show.daily_dates,
        daily_ranks: Array.from({ length: 7 }, () => show.rank),
      }));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(payload),
      });
      return;
    }
    await route.fallback();
  });
}

test('navigates to editorial, renders embedded telemetry widgets, and passes axe accessibility checks', async ({ page }) => {
  await mockEditorialSupabase(page);
  await page.goto('/');

  await page.getByRole('navigation', { name: 'Main Navigation' }).getByRole('button', { name: 'Articles' }).click();
  await expect(page).toHaveURL('/articles');
  await expect(page.getByRole('heading', { name: 'TV Arena Editorial', level: 1 })).toBeVisible();

  const indexAxe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(indexAxe.violations.filter((v) => ['critical', 'serious'].includes(v.impact || ''))).toEqual([]);

  await page.getByRole('link', { name: /Why Prestige Sci-Fi Holds Multi-Week Engagement/i }).click();
  await expect(page).toHaveURL('/articles/prestige-sci-fi-sustained-engagement');
  await expect(page.getByTestId('editorial-show-card-severance')).toBeVisible();
  await expect(page.getByTestId('editorial-sparkline-severance')).toBeVisible();
  await expect(page.getByTestId('editorial-trajectory-card')).toBeVisible();
  await expect(page.getByTestId('editorial-arena-card-severance-silo')).toBeVisible();

  await page.getByRole('button', { name: 'rank' }).click();
  await expect(page.getByText(/Rank scale: #1/i)).toBeVisible();

  const detailAxe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(detailAxe.violations.filter((v) => ['critical', 'serious'].includes(v.impact || ''))).toEqual([]);
});

test('maintains responsive layout with zero horizontal overflow on mobile viewports', async ({ page }) => {
  await mockEditorialSupabase(page);
  await page.setViewportSize({ width: 375, height: 812 });

  for (const routePath of ['/articles', '/articles/prestige-sci-fi-sustained-engagement']) {
    await page.goto(routePath);
    await page.locator('main').waitFor();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(overflow, `unexpected horizontal overflow on ${routePath}`).toBe(false);

    const mobileAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(mobileAxe.violations.filter((v) => ['critical', 'serious'].includes(v.impact || ''))).toEqual([]);
  }
});
