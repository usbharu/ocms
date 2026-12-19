import { expect, type Page, test } from '@playwright/test';

const travelId = '11111111-1111-4111-8111-111111111111';
const groups = [
  { group_id: 'default', name: 'default', builtin: true },
  { group_id: 'all', name: 'all', builtin: true },
  { group_id: travelId, name: '旅行', builtin: false },
];
const asset = {
  asset_id: 'image',
  filename: 'Group image.png',
  mime_type: 'image/png',
  tags: [],
  characters: [],
  status: 'ready',
  rating: 'general',
};

async function mockAuth(page: Page) {
  await page.route('**/auth/config', (route) =>
    route.fulfill({ json: { development: true } }),
  );
}

async function mockAPI(route: import('@playwright/test').Route) {
  const url = new URL(route.request().url());
  if (url.pathname === '/api/v1/me') {
    await route.fulfill({
      json: { principal_id: 'demo', csrf_token: 'test' },
    });
    return true;
  }
  if (url.pathname === '/api/v1/groups') {
    await route.fulfill({ json: { groups } });
    return true;
  }
  return false;
}

test('changing target groups keeps tag, kind, ratings and sort filters', async ({
  page,
}) => {
  await mockAuth(page);
  const lists: URL[] = [];
  await page.route('**/api/v1/**', async (route) => {
    if (await mockAPI(route)) return;
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v1/assets') {
      lists.push(url);
      return route.fulfill({ json: { assets: [asset], total: 1 } });
    }
    if (url.pathname.endsWith('/renditions'))
      return route.fulfill({ json: { renditions: [] } });
    if (url.pathname.endsWith('/jobs'))
      return route.fulfill({ json: { jobs: [] } });
    return route.fulfill({ json: {} });
  });
  await page.goto(
    '/library?tag=旅行&kind=image&ratings=general&sort=updated_desc',
  );
  await expect(
    page.getByRole('heading', { name: 'タグ：旅行', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: '対象グループ' }).click();
  await page.getByRole('checkbox', { name: '旅行', exact: true }).check();
  await page.getByRole('button', { name: '検索', exact: true }).click();
  const filters = (url: URL) => ({
    groups: url.searchParams.getAll('group_id'),
    tag: url.searchParams.get('tag'),
    kind: url.searchParams.get('kind'),
    ratings: url.searchParams.get('ratings'),
    sort: url.searchParams.get('sort'),
  });
  await expect
    .poll(() => lists.at(-1) && filters(lists.at(-1) as URL))
    .toEqual({
      groups: ['default', travelId],
      tag: '旅行',
      kind: 'image',
      ratings: 'general',
      sort: 'updated_desc',
    });
  expect(filters(new URL(page.url()))).toEqual({
    groups: ['default', travelId],
    tag: '旅行',
    kind: 'image',
    ratings: 'general',
    sort: 'updated_desc',
  });
});

test('changing target groups in text search keeps kind, ratings and sort', async ({
  page,
}) => {
  await mockAuth(page);
  const searches: unknown[] = [];
  await page.route('**/api/v1/**', async (route) => {
    if (await mockAPI(route)) return;
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/api/v1/search') {
      searches.push(request.postDataJSON());
      return route.fulfill({ json: { assets: [asset] } });
    }
    if (url.pathname.endsWith('/renditions'))
      return route.fulfill({ json: { renditions: [] } });
    if (url.pathname.endsWith('/jobs'))
      return route.fulfill({ json: { jobs: [] } });
    return route.fulfill({ json: {} });
  });
  await page.goto(
    '/library?q=sample&mode=semantic&kind=image&ratings=general&sort=updated_desc',
  );
  await expect(
    page.getByRole('heading', { name: '「sample」の検索結果', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: '対象グループ' }).click();
  await page.getByRole('checkbox', { name: '旅行', exact: true }).check();
  await page.getByRole('button', { name: '検索', exact: true }).click();
  await expect
    .poll(() => searches.at(-1))
    .toEqual({
      group_id: ['default', travelId],
      query: 'sample',
      mode: 'semantic',
      limit: 200,
      media_types: ['image'],
      ratings: ['general'],
    });
  const params = new URL(page.url()).searchParams;
  expect(params.getAll('group_id')).toEqual(['default', travelId]);
  expect(params.get('q')).toBe('sample');
  expect(params.get('mode')).toBe('semantic');
  expect(params.get('kind')).toBe('image');
  expect(params.get('ratings')).toBe('general');
  expect(params.get('sort')).toBe('updated_desc');
});

test('library search selects multiple target groups and all is exclusive', async ({
  page,
}) => {
  await mockAuth(page);
  const searches: unknown[] = [];
  const listScopes: string[][] = [];
  await page.route('**/api/v1/**', async (route) => {
    if (await mockAPI(route)) return;
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/api/v1/assets') {
      listScopes.push(url.searchParams.getAll('group_id'));
      return route.fulfill({ json: { assets: [asset], total: 1 } });
    }
    if (url.pathname === '/api/v1/search') {
      searches.push(request.postDataJSON().group_id);
      return route.fulfill({ json: { assets: [asset] } });
    }
    if (url.pathname.endsWith('/renditions'))
      return route.fulfill({ json: { renditions: [] } });
    if (url.pathname.endsWith('/jobs'))
      return route.fulfill({ json: { jobs: [] } });
    return route.fulfill({ json: {} });
  });
  await page.goto('/library');
  await expect.poll(() => listScopes.at(-1)).toEqual(['default']);
  await page.getByRole('button', { name: '対象グループ' }).click();
  const base = page.getByRole('checkbox', { name: 'default', exact: true });
  const all = page.getByRole('checkbox', { name: 'all', exact: true });
  const travel = page.getByRole('checkbox', { name: '旅行', exact: true });
  await expect(base).toBeChecked();
  await travel.check();
  await expect(base).toBeChecked();
  await expect(travel).toBeChecked();
  await page.getByRole('searchbox', { name: '検索クエリ' }).fill('sample');
  await page.getByRole('button', { name: '検索', exact: true }).click();
  await expect.poll(() => searches.at(-1)).toEqual(['default', travelId]);
  const searched = new URL(page.url());
  expect(searched.searchParams.getAll('group_id')).toEqual([
    'default',
    travelId,
  ]);
  await expect(page).toHaveURL(/q=sample/);
  await page.getByRole('button', { name: '対象グループ' }).click();
  await all.check();
  await expect(all).toBeChecked();
  await expect(base).not.toBeChecked();
  await expect(travel).not.toBeChecked();
  await page.getByRole('button', { name: '検索', exact: true }).click();
  await expect.poll(() => searches.at(-1)).toBe('all');
  expect(new URL(page.url()).searchParams.getAll('group_id')).toEqual(['all']);
});

test('favorites, tags and series search expose the target group dropdown', async ({
  page,
}) => {
  await mockAuth(page);
  const tagScopes: string[][] = [];
  const suggestions: unknown[] = [];
  await page.route('**/api/v1/**', async (route) => {
    if (await mockAPI(route)) return;
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/api/v1/assets') {
      if (url.pathname.includes('/seed')) {
        return route.fulfill({ json: { ...asset, asset_id: 'seed' } });
      }
      return route.fulfill({ json: { assets: [asset], total: 1 } });
    }
    if (url.pathname === '/api/v1/assets/seed')
      return route.fulfill({ json: { ...asset, asset_id: 'seed' } });
    if (url.pathname === '/api/v1/search')
      return route.fulfill({ json: { assets: [asset] } });
    if (url.pathname === '/api/v1/tags') {
      tagScopes.push(url.searchParams.getAll('group_id'));
      return route.fulfill({ json: { tags: [], total: 0, links: [] } });
    }
    if (url.pathname === '/api/v1/series/suggestions') {
      suggestions.push(request.postDataJSON().group_id);
      return route.fulfill({ json: { assets: [] } });
    }
    if (url.pathname.endsWith('/renditions'))
      return route.fulfill({ json: { renditions: [] } });
    if (url.pathname.endsWith('/jobs'))
      return route.fulfill({ json: { jobs: [] } });
    return route.fulfill({ json: {} });
  });

  await page.goto('/favorites');
  await expect(
    page.getByRole('button', { name: '対象グループ' }),
  ).toBeVisible();
  await page.getByRole('button', { name: '対象グループ' }).click();
  await expect(
    page.getByRole('checkbox', { name: 'default', exact: true }),
  ).not.toBeChecked();
  await page.getByRole('checkbox', { name: '旅行', exact: true }).check();

  await page.goto('/tags');
  await expect.poll(() => tagScopes.length).toBeGreaterThan(0);
  expect(tagScopes.at(-1)).toEqual([]);
  await page.getByRole('button', { name: '対象グループ' }).click();
  await page.getByRole('checkbox', { name: '旅行', exact: true }).check();
  await expect.poll(() => tagScopes.at(-1)).toEqual([travelId]);
  await page.getByRole('checkbox', { name: 'all', exact: true }).check();
  await expect.poll(() => tagScopes.at(-1)).toEqual(['all']);
  await expect(
    page.getByRole('checkbox', { name: '旅行', exact: true }),
  ).not.toBeChecked();

  await page.goto('/series/new?source=seed');
  await expect.poll(() => suggestions.length).toBeGreaterThan(0);
  expect(suggestions[0]).toBeUndefined();
  await page.getByRole('button', { name: '対象グループ' }).click();
  await page.getByRole('checkbox', { name: '旅行', exact: true }).check();
  await page.getByRole('button', { name: '再検索', exact: true }).click();
  await expect.poll(() => suggestions.at(-1)).toBe(travelId);
});
