import { expect, type Page, test } from '@playwright/test';

async function mockSession(page: Page) {
  await page.route('**/auth/config', (route) =>
    route.fulfill({ json: { development: true } }),
  );
  await page.route('**/api/v1/me', (route) =>
    route.fulfill({
      json: { principal_id: 'demo', csrf_token: 'test-csrf' },
    }),
  );
  await page.route('**/api/v1/assets**', (route) =>
    route.fulfill({ json: { assets: [] } }),
  );
}

test.beforeEach(async ({ page }) => {
  await mockSession(page);
});

test('follows the system color scheme by default', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/library');
  await expect(page.locator('html')).not.toHaveAttribute('data-theme');
  await expect(page.locator('.app-header')).toHaveCSS(
    'background-color',
    'oklch(0.22 0.014 158)',
  );
  await expect(
    page.getByRole('button', { name: 'システムに合わせる' }),
  ).toHaveAttribute('aria-pressed', 'true');

  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('.app-header')).toHaveCSS(
    'background-color',
    'oklch(0.99 0.004 150)',
  );
});

test('remembers an explicit theme over the system preference', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/library');

  await page.getByRole('button', { name: 'ライト', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('.app-header')).toHaveCSS(
    'background-color',
    'oklch(0.99 0.004 150)',
  );
  expect(await page.evaluate(() => localStorage.getItem('ocms.theme'))).toBe(
    'light',
  );

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('.app-header')).toHaveCSS(
    'background-color',
    'oklch(0.99 0.004 150)',
  );

  await page.getByRole('button', { name: 'ダーク', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('.app-header')).toHaveCSS(
    'background-color',
    'oklch(0.22 0.014 158)',
  );

  await page.getByRole('button', { name: 'システムに合わせる' }).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme');
  await expect(page.locator('.app-header')).toHaveCSS(
    'background-color',
    'oklch(0.22 0.014 158)',
  );
});
