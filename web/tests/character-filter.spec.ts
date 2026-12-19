import { expect, test } from '@playwright/test';

const image =
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240" fill="#b6cec4"/></svg>';

test('character presence filter updates URL, API conditions and membership after editing', async ({
  page,
}) => {
  let assets = [
    {
      asset_id: 'hero',
      filename: 'ヒーロー.png',
      mime_type: 'image/png',
      tags: [],
      characters: ['hero'],
      status: 'ready',
      rating: 'general',
    },
    {
      asset_id: 'landscape',
      filename: '風景.png',
      mime_type: 'image/png',
      tags: [],
      characters: [],
      status: 'ready',
      rating: 'general',
    },
    {
      asset_id: 'voice',
      filename: '音声.ogg',
      mime_type: 'audio/ogg',
      tags: [],
      characters: [],
      status: 'ready',
      rating: 'general',
    },
  ];
  const requested: (string | null)[] = [];
  const selectedFromQuery = (url: URL) => {
    if (!url.searchParams.has('has_character')) return undefined;
    const raw = url.searchParams.get('has_character') ?? '';
    return raw === '' ? [] : raw.split(',');
  };
  const filterAssets = (selected: string[] | undefined) =>
    assets.filter(
      (asset) =>
        !selected ||
        selected.includes(String((asset.characters?.length ?? 0) > 0)),
    );
  let searchSelection: boolean[] | undefined;
  await page.route('**/auth/config', (route) =>
    route.fulfill({ json: { development: true } }),
  );
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === '/api/v1/me')
      return route.fulfill({
        json: { principal_id: 'demo', csrf_token: 'synthetic' },
      });
    if (path === '/api/v1/assets' && route.request().method() === 'GET') {
      const selected = selectedFromQuery(url);
      requested.push(
        url.searchParams.has('has_character')
          ? (url.searchParams.get('has_character') ?? '')
          : null,
      );
      const visible = filterAssets(selected);
      return route.fulfill({
        json: { assets: visible, total: visible.length },
      });
    }
    if (path === '/api/v1/search') {
      const body = route.request().postDataJSON();
      searchSelection = body.has_character;
      const visible = filterAssets(
        body.has_character === undefined
          ? undefined
          : body.has_character.map(String),
      );
      return route.fulfill({ json: { assets: visible } });
    }
    if (path.endsWith('/preview') || path.endsWith('/content'))
      return route.fulfill({ contentType: 'image/svg+xml', body: image });
    if (path.endsWith('/renditions'))
      return route.fulfill({ json: { renditions: [] } });
    if (path.endsWith('/jobs')) return route.fulfill({ json: { jobs: [] } });
    const id = path.split('/').at(-1);
    if (route.request().method() === 'PATCH') {
      assets = assets.map((asset) =>
        asset.asset_id === id
          ? { ...asset, ...route.request().postDataJSON() }
          : asset,
      );
    }
    return route.fulfill({
      json: assets.find((asset) => asset.asset_id === id),
    });
  });
  await page.goto('/library');
  await expect(page.locator('.file')).toHaveCount(3);
  const withCharacters = page.getByRole('checkbox', {
    name: 'あり',
    exact: true,
  });
  const withoutCharacters = page.getByRole('checkbox', {
    name: 'なし',
    exact: true,
  });
  await expect(withCharacters).toBeChecked();
  await expect(withoutCharacters).toBeChecked();

  await withoutCharacters.uncheck();
  await expect(page).toHaveURL(/\/library\?has_character=true$/);
  await expect(page.locator('.file')).toHaveCount(1);
  await expect.poll(() => requested.at(-1)).toBe('true');

  await withCharacters.uncheck();
  await expect(page).toHaveURL(/\/library\?has_character=none$/);
  await expect(page.locator('.file')).toHaveCount(0);
  await expect.poll(() => requested.at(-1)).toBe('');

  await withoutCharacters.check();
  await expect(page).toHaveURL(/\/library\?has_character=false$/);
  await expect(page.locator('.file')).toHaveCount(2);
  await expect.poll(() => requested.at(-1)).toBe('false');

  await page.getByRole('searchbox').fill('synthetic');
  await page.getByRole('button', { name: '検索', exact: true }).click();
  await expect
    .poll(() => page.url())
    .toContain('q=synthetic&has_character=false');
  await expect.poll(() => searchSelection).toEqual([false]);
  await expect(page.locator('.file')).toHaveCount(2);

  await page.goto('/library?has_character=invalid');
  await expect(page).toHaveURL(/\/library$/);
  await expect(page.locator('.file')).toHaveCount(3);

  await page.goto('/library?has_character=false');
  await expect(page.locator('.file')).toHaveCount(2);
  await expect(withCharacters).not.toBeChecked();
  await expect(withoutCharacters).toBeChecked();
  await page.getByRole('button', { name: '風景.png', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'キャラクター', exact: true })
    .fill('hero');
  await page
    .getByRole('button', { name: 'キャラクターを追加', exact: true })
    .click();
  await expect(
    page.getByRole('status').filter({ hasText: '保存しました' }),
  ).toBeVisible();
  await expect(page.locator('.file')).toHaveCount(1);
});
