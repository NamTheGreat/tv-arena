import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { mockSupabase } from './helpers';

test('developer portal renders API docs, interactive explorer, and is reachable from nav', async ({ page }) => {
  await mockSupabase(page);
  await page.route('**/v1/leaderboard**', async (route) => {
    const apiKey = route.request().headers()['x-api-key'];
    if (!apiKey) {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'unauthorized', message: 'Missing API key.' } }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: {
        'X-Cache': 'HIT',
        'X-RateLimit-Limit': '60',
        'X-RateLimit-Remaining': '59',
        'X-RateLimit-Reset': '1797500000',
      },
      body: JSON.stringify({
        data: [{ slug: 'show-1', title: 'Show 1', rank: 1, current_7d_score: 100 }],
        meta: { total: 1, limit: 50, offset: 0 },
      }),
    });
  });

  await page.goto('/');
  await page.getByRole('navigation', { name: 'Main Navigation' }).getByRole('button', { name: 'Developers' }).click();
  await expect(page).toHaveURL(/\/developers$/);
  await expect(page.getByRole('heading', { name: 'Developer API Portal', level: 1 })).toBeVisible();

  await page.getByLabel('API Key (X-API-Key)').fill('tva_live_playwright_demo_key_1234567890');
  await page.getByRole('button', { name: 'Send Request' }).click();
  await expect(page.getByText('HTTP 200 OK')).toBeVisible();
  await expect(page.getByText('X-Cache: HIT')).toBeVisible();
  await expect(page.getByText('Rate Limit: 59 / 60')).toBeVisible();

  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(results.violations.filter((v) => ['critical', 'serious'].includes(v.impact || ''))).toEqual([]);
});

for (const viewport of [
  { name: 'phone', width: 375, height: 800 },
  { name: 'tablet', width: 768, height: 1000 },
  { name: 'desktop', width: 1280, height: 900 },
]) {
  test(`developer portal fits ${viewport.name} viewport without horizontal scrolling`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await mockSupabase(page);
    await page.goto('/developers');
    await expect(page.getByRole('heading', { name: 'Developer API Portal', level: 1 })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}
