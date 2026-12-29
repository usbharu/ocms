import { expect, type Page, test } from '@playwright/test';

const tinyJpeg = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD3+iiigD//2Q==',
  'base64',
);

type Entry = { tag: number; type: number; count: number; data: Buffer };

function ascii(text: string): Pick<Entry, 'type' | 'count' | 'data'> {
  return {
    type: 2,
    count: text.length + 1,
    data: Buffer.from(`${text}\0`, 'latin1'),
  };
}

function shorts(values: number[]) {
  const data = Buffer.alloc(values.length * 2);
  values.forEach((value, index) => {
    data.writeUInt16LE(value, index * 2);
  });
  return { type: 3, count: values.length, data };
}

function longs(values: number[]) {
  const data = Buffer.alloc(values.length * 4);
  values.forEach((value, index) => {
    data.writeUInt32LE(value, index * 4);
  });
  return { type: 4, count: values.length, data };
}

function rationals(values: [number, number][], signed = false) {
  const data = Buffer.alloc(values.length * 8);
  values.forEach(([numerator, denominator], index) => {
    if (signed) {
      data.writeInt32LE(numerator, index * 8);
      data.writeInt32LE(denominator, index * 8 + 4);
    } else {
      data.writeUInt32LE(numerator, index * 8);
      data.writeUInt32LE(denominator, index * 8 + 4);
    }
  });
  return { type: signed ? 10 : 5, count: values.length, data };
}

function tiffWithExif() {
  const item = (
    tag: number,
    value: Pick<Entry, 'type' | 'count' | 'data'>,
  ): Entry => ({ tag, ...value });
  const ifd0: Entry[] = [
    item(0x010f, ascii('SONY')),
    item(0x0110, ascii('ILCE-7M4')),
    item(0x8769, longs([0])),
    item(0x8825, longs([0])),
  ];
  const exif: Entry[] = [
    item(0x829a, rationals([[1, 250]])),
    item(0x829d, rationals([[28, 10]])),
    item(0x8827, shorts([400])),
    item(0x8822, shorts([3])),
    item(0x9003, ascii('2026:12:30 14:05:09')),
    item(0x9204, rationals([[-1, 3]], true)),
    item(0x9207, shorts([5])),
    item(0x9209, shorts([0x19])),
    item(0x920a, rationals([[350, 10]])),
    item(0xa405, shorts([35])),
    item(0xa434, ascii('FE 35mm F1.8')),
  ];
  const gps: Entry[] = [
    item(0x0001, ascii('N')),
    item(
      0x0002,
      rationals([
        [35, 1],
        [41, 1],
        [3036, 100],
      ]),
    ),
    item(0x0003, ascii('E')),
    item(
      0x0004,
      rationals([
        [139, 1],
        [46, 1],
        [135, 100],
      ]),
    ),
    item(0x0005, shorts([0])),
    item(0x0006, rationals([[420, 10]])),
  ];
  const ifdSize = (entries: Entry[]) => 2 + entries.length * 12 + 4;
  const ifd0Offset = 8;
  const exifOffset = ifd0Offset + ifdSize(ifd0);
  const gpsOffset = exifOffset + ifdSize(exif);
  const dataOffset = gpsOffset + ifdSize(gps);
  ifd0[2] = item(0x8769, longs([exifOffset]));
  ifd0[3] = item(0x8825, longs([gpsOffset]));
  const sections = [
    { offset: ifd0Offset, entries: ifd0 },
    { offset: exifOffset, entries: exif },
    { offset: gpsOffset, entries: gps },
  ];
  const external = sections
    .flatMap((section) => section.entries)
    .filter((entry) => entry.data.length > 4)
    .reduce((total, entry) => total + entry.data.length, 0);
  const bytes = Buffer.alloc(dataOffset + external);
  bytes.write('II', 0, 'latin1');
  bytes.writeUInt16LE(42, 2);
  bytes.writeUInt32LE(ifd0Offset, 4);
  let cursor = dataOffset;
  for (const section of sections) {
    bytes.writeUInt16LE(section.entries.length, section.offset);
    section.entries.forEach((entry, index) => {
      const position = section.offset + 2 + index * 12;
      bytes.writeUInt16LE(entry.tag, position);
      bytes.writeUInt16LE(entry.type, position + 2);
      bytes.writeUInt32LE(entry.count, position + 4);
      if (entry.data.length <= 4) entry.data.copy(bytes, position + 8);
      else {
        bytes.writeUInt32LE(cursor, position + 8);
        entry.data.copy(bytes, cursor);
        cursor += entry.data.length;
      }
    });
    bytes.writeUInt32LE(0, section.offset + 2 + section.entries.length * 12);
  }
  return bytes;
}

function jpegWithExif() {
  const tiff = tiffWithExif();
  const length = tiff.length + 8;
  const bytes = Buffer.alloc(2 + 2 + length + tinyJpeg.length - 2);
  tinyJpeg.copy(bytes, 0, 0, 2);
  bytes[2] = 0xff;
  bytes[3] = 0xe1;
  bytes.writeUInt16BE(length, 4);
  bytes.write('Exif\0\0', 6, 'latin1');
  tiff.copy(bytes, 12);
  tinyJpeg.copy(bytes, 12 + tiff.length, 2);
  return bytes;
}

function pngChunk(type: string, data: Buffer) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 'latin1');
  data.copy(chunk, 8);
  return chunk;
}

function pngWithText(chunks: [string, string][]) {
  const signature = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ]);
  return Buffer.concat([
    signature,
    ...chunks.map(([keyword, text]) =>
      pngChunk(
        'tEXt',
        Buffer.concat([
          Buffer.from(keyword, 'latin1'),
          Buffer.from([0]),
          Buffer.from(text, 'utf8'),
        ]),
      ),
    ),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const vrcxJson = JSON.stringify({
  application: 'VRCX',
  version: 1,
  author: { id: 'usr_author', displayName: 'Aoi' },
  world: {
    name: '夕暮れのワールド',
    id: 'wrld_test',
    instanceId: 'wrld_test:12345~private(usr_author)~region(jp)',
  },
  players: [
    { id: 'usr_author', displayName: 'Aoi' },
    { id: 'usr_friend', displayName: 'Ren' },
  ],
});
const vrcXmp = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/"><xmp:CreatorTool>VRChat</xmp:CreatorTool><xmp:Author>Aoi</xmp:Author><xmp:CreateDate>2025-10-05T00:16:24.4735510-04:00</xmp:CreateDate></rdf:Description><rdf:Description xmlns:vrc="http://ns.vrchat.com/vrc/1.0/"><vrc:WorldID>wrld_test</vrc:WorldID><vrc:WorldDisplayName>夕暮れのワールド</vrc:WorldDisplayName><vrc:AuthorID>usr_author</vrc:AuthorID></rdf:Description></rdf:RDF></x:xmpmeta>`;
const comfyPrompt = JSON.stringify({
  '1': {
    class_type: 'CheckpointLoaderSimple',
    inputs: { ckpt_name: 'dreamshaper.safetensors' },
  },
  '2': { class_type: 'CLIPTextEncode', inputs: { text: 'sunset city' } },
  '3': { class_type: 'CLIPTextEncode', inputs: { text: 'blurry' } },
  '4': {
    class_type: 'EmptyLatentImage',
    inputs: { width: 832, height: 1216 },
  },
  '5': {
    class_type: 'KSampler',
    inputs: {
      seed: 12345,
      steps: 28,
      cfg: 7.5,
      sampler_name: 'euler',
      scheduler: 'karras',
      positive: ['2', 0],
      negative: ['3', 0],
    },
  },
}).replace('"seed":12345', '"seed":1234567890123456789');
const comfyWorkflow = JSON.stringify({
  nodes: [
    { id: 1, type: 'KSampler' },
    { id: 2, type: 'CLIPTextEncode' },
  ],
});

const assets = [
  {
    asset_id: 'camera',
    filename: '夕暮れの街.jpg',
    mime_type: 'image/jpeg',
    tags: ['街'],
    status: 'ready',
  },
  {
    asset_id: 'plain',
    filename: '撮影情報なし.jpg',
    mime_type: 'image/jpeg',
    tags: [],
    status: 'ready',
  },
  {
    asset_id: 'vrc',
    filename: 'VRChat_2025-10-05.png',
    mime_type: 'image/png',
    tags: [],
    status: 'ready',
  },
  {
    asset_id: 'comfy',
    filename: 'comfy_output.png',
    mime_type: 'image/png',
    tags: [],
    status: 'ready',
  },
];
const preview =
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#dce9e5"/><circle cx="470" cy="100" r="38" fill="#f6e6b9"/><path d="M0 310 210 80 430 350 530 200 640 320V400H0Z" fill="#86a594"/></svg>';

async function mockAPI(page: Page) {
  const ranges: { asset: string; range: string | undefined }[] = [];
  const exifJpeg = jpegWithExif();
  const contents: Record<string, Buffer> = {
    camera: exifJpeg,
    plain: tinyJpeg,
    vrc: pngWithText([
      ['Description', vrcxJson],
      ['XML:com.adobe.xmp', vrcXmp],
    ]),
    comfy: pngWithText([
      ['prompt', comfyPrompt],
      ['workflow', comfyWorkflow],
    ]),
  };
  await page.route('**/auth/config', (route) =>
    route.fulfill({ json: { development: true } }),
  );
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const method = route.request().method();
    if (path === '/api/v1/me')
      return route.fulfill({
        json: { principal_id: 'demo', csrf_token: 'test-csrf' },
      });
    if (path === '/api/v1/groups')
      return route.fulfill({
        json: {
          groups: ['default', 'all'].map((id) => ({
            group_id: id,
            name: id,
            builtin: true,
          })),
        },
      });
    if (/^\/api\/v1\/assets\/[^/]+\/groups$/.test(path))
      return route.fulfill({ json: { group_ids: ['default', 'all'] } });
    if (path === '/api/v1/assets') return route.fulfill({ json: { assets } });
    if (path.endsWith('/renditions') && method === 'GET')
      return route.fulfill({
        json: {
          renditions: [
            {
              rendition_id: 'thumb',
              profile_id: 'thumbnail-v1',
              mime_type: 'image/webp',
            },
          ],
        },
      });
    if (path.endsWith('/jobs')) return route.fulfill({ json: { jobs: [] } });
    if (path.endsWith('/content')) {
      const id = path.split('/')[4];
      const range = route.request().headers().range;
      ranges.push({ asset: id, range });
      const isJpeg = id === 'camera' || id === 'plain';
      return route.fulfill({
        contentType: isJpeg ? 'image/jpeg' : 'image/png',
        headers: { 'Accept-Ranges': 'bytes' },
        body: contents[id] ?? tinyJpeg,
      });
    }
    if (path.endsWith('/preview') || path.endsWith('/renditions'))
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: preview,
      });
    const id = path.split('/').at(-1);
    return route.fulfill({
      json: assets.find((asset) => asset.asset_id === id),
    });
  });
  return ranges;
}

test('shows EXIF graphically in the detail panel', async ({ page }) => {
  const ranges = await mockAPI(page);
  await page.goto('/');
  await page
    .getByRole('button', { name: '夕暮れの街.jpg', exact: true })
    .click();
  const details = page.getByRole('region', { name: 'ファイル詳細' });
  await details.getByText('EXIF・メタデータ', { exact: true }).click();
  await expect(
    details.getByRole('heading', { name: 'ILCE-7M4' }),
  ).toBeVisible();
  const gauges = details.locator('.exif-gauges');
  await expect(gauges.getByText('f/2.8', { exact: true })).toBeVisible();
  await expect(gauges.getByText('1/250 s', { exact: true })).toBeVisible();
  await expect(gauges.getByText('ISO 400', { exact: true })).toBeVisible();
  await expect(
    details.locator('.exif-hero').getByText('FE 35mm F1.8'),
  ).toBeVisible();
  const chips = details.locator('.exif-chips');
  await expect(chips.getByText('絞り優先AE', { exact: true })).toBeVisible();
  await expect(chips.getByText('分割', { exact: true })).toBeVisible();
  await expect(chips.getByText('自動発光', { exact: true })).toBeVisible();
  await expect(
    details.locator('.exif-extra').getByText('-0.3 EV', { exact: true }),
  ).toBeVisible();
  await expect(details.locator('.exif-gps-coords')).toContainText(
    '35.69177° N, 139.76704° E',
  );
  await expect(
    details
      .locator('.exif-gps')
      .getByRole('link', { name: 'OpenStreetMapで開く' }),
  ).toHaveAttribute('href', /mlat=35\.691767&mlon=139\.767042/);
  expect(ranges).toContainEqual({
    asset: 'camera',
    range: 'bytes=0-2097151',
  });
  await details.getByText('すべてのタグ', { exact: false }).click();
  const records = details.locator('.exif-records');
  await expect(records.getByText('撮影日時', { exact: true })).toBeVisible();
  await expect(records.getByText('2026:12:30 14:05:09')).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test('shows VRCX and VRChat screenshot metadata in the detail panel', async ({
  page,
}) => {
  await mockAPI(page);
  await page.goto('/');
  await page
    .getByRole('button', { name: 'VRChat_2025-10-05.png', exact: true })
    .click();
  const details = page.getByRole('region', { name: 'ファイル詳細' });
  await details.getByText('EXIF・メタデータ', { exact: true }).click();
  const vrc = details.getByRole('region', { name: 'VRChat情報' });
  await expect(vrc).toBeVisible();
  await expect(vrc.getByText('VRCX + VRChat', { exact: true })).toBeVisible();
  await expect(
    vrc.getByRole('heading', { name: '夕暮れのワールド' }),
  ).toBeVisible();
  await expect(vrc.getByText('プライベート', { exact: true })).toBeVisible();
  await expect(vrc.getByText('日本', { exact: true })).toBeVisible();
  await expect(vrc.getByText('Aoi', { exact: true }).first()).toBeVisible();
  await expect(vrc.getByText('Ren', { exact: true })).toBeVisible();
  await expect(
    vrc.getByRole('link', { name: 'VRChatでワールドを開く' }),
  ).toHaveAttribute('href', 'https://vrchat.com/home/world/wrld_test');
});

test('shows ComfyUI prompt, workflow and settings in the detail panel', async ({
  page,
}) => {
  await mockAPI(page);
  await page.goto('/');
  await page
    .getByRole('button', { name: 'comfy_output.png', exact: true })
    .click();
  const details = page.getByRole('region', { name: 'ファイル詳細' });
  await details.getByText('EXIF・メタデータ', { exact: true }).click();
  const generation = details.getByRole('region', { name: '生成情報' });
  await expect(generation).toBeVisible();
  await expect(generation.getByText('ComfyUI', { exact: true })).toBeVisible();
  await expect(
    generation.getByText('dreamshaper.safetensors', { exact: true }),
  ).toBeVisible();
  await expect(
    generation.locator('.exif-meter').getByText('28', { exact: true }),
  ).toBeVisible();
  await expect(
    generation.locator('.exif-meter').getByText('7.5', { exact: true }),
  ).toBeVisible();
  await expect(
    generation.getByText('1234567890123456789', { exact: true }),
  ).toBeVisible();
  await expect(
    generation.getByText('832 × 1216', { exact: true }),
  ).toBeVisible();
  await expect(generation.locator('.exif-prompt')).toContainText('sunset city');
  await expect(generation.getByText('KSampler', { exact: true })).toBeVisible();
  await generation.getByText('ネガティブプロンプト', { exact: true }).click();
  await expect(generation.locator('.exif-negative p')).toHaveText('blurry');
  await generation.getByText('埋め込みデータ', { exact: false }).click();
  await expect(generation.locator('.exif-raw')).toContainText('prompt');
});

test('shows an empty state when an image has no EXIF', async ({ page }) => {
  await mockAPI(page);
  await page.goto('/');
  await page
    .getByRole('button', { name: '撮影情報なし.jpg', exact: true })
    .click();
  const details = page.getByRole('region', { name: 'ファイル詳細' });
  await details.getByText('EXIF・メタデータ', { exact: true }).click();
  await expect(
    details.getByText('EXIF・メタデータは見つかりませんでした'),
  ).toBeVisible();
});

test('retries when EXIF content cannot be loaded', async ({ page }) => {
  let fail = true;
  await mockAPI(page);
  await page.route('**/api/v1/assets/camera/content', (route) =>
    fail
      ? route.fulfill({ status: 503, json: { error: 'unavailable' } })
      : route.fallback(),
  );
  await page.goto('/');
  await page
    .getByRole('button', { name: '夕暮れの街.jpg', exact: true })
    .click();
  const details = page.getByRole('region', { name: 'ファイル詳細' });
  await details.getByText('EXIF・メタデータ', { exact: true }).click();
  await expect(
    details.getByText('メタデータを読み込めませんでした。'),
  ).toBeVisible();
  fail = false;
  await details.getByRole('button', { name: '再試行' }).click();
  await expect(
    details.getByRole('heading', { name: 'ILCE-7M4' }),
  ).toBeVisible();
});
