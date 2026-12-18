import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { mockSupabase } from './helpers';

test('for-you tab navigates cleanly, shows signed-out onboarding, and passes axe checks', async ({ page }) => {
  await mockSupabase(page);
  await page.goto('/');

  await page.getByRole('navigation', { name: 'Main Navigation' }).getByRole('button', { name: 'For You' }).click();
  await expect(page).toHaveURL(/\/for-you$/);
  await expect(page.getByRole('heading', { name: 'For You', level: 1 })).toBeVisible();
  await expect(page.getByText(/star at least 3 shows/i)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();

  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations.filter((v) => ['critical', 'serious'].includes(v.impact || ''))).toEqual([]);
});
