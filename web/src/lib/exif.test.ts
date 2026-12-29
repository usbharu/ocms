import { describe, expect, it } from 'vitest';
import {
  describeVrcInstance,
  fieldOfViewDegrees,
  flashLabel,
  formatAperture,
  formatExifDate,
  formatExposureBias,
  formatShutter,
  loadImageMetadata,
  orientationLabel,
  parseExif,
  parseImageMetadata,
  supportsMetadata,
} from './exif';

type Entry = { tag: number; type: number; count: number; data: Uint8Array };

function ascii(text: string): Pick<Entry, 'type' | 'count' | 'data'> {
  const data = new Uint8Array(text.length + 1);
  for (let index = 0; index < text.length; index++)
    data[index] = text.charCodeAt(index);
  return { type: 2, count: data.length, data };
}

function shorts(values: number[], little: boolean) {
  const data = new Uint8Array(values.length * 2);
  const view = new DataView(data.buffer);
  values.forEach((value, index) => {
    view.setUint16(index * 2, value, little);
  });
  return { type: 3, count: values.length, data };
}

function longs(values: number[], little: boolean) {
  const data = new Uint8Array(values.length * 4);
  const view = new DataView(data.buffer);
  values.forEach((value, index) => {
    view.setUint32(index * 4, value, little);
  });
  return { type: 4, count: values.length, data };
}

function rationals(
  values: [number, number][],
  little: boolean,
  signed = false,
) {
  const data = new Uint8Array(values.length * 8);
  const view = new DataView(data.buffer);
  values.forEach(([numerator, denominator], index) => {
    if (signed) {
      view.setInt32(index * 8, numerator, little);
      view.setInt32(index * 8 + 4, denominator, little);
    } else {
      view.setUint32(index * 8, numerator, little);
      view.setUint32(index * 8 + 4, denominator, little);
    }
  });
  return {
    type: signed ? 10 : 5,
    count: values.length,
    data,
  };
}

function entry(
  tag: number,
  value: Pick<Entry, 'type' | 'count' | 'data'>,
): Entry {
  return { tag, ...value };
}

function buildTiff(
  options: {
    little?: boolean;
    apexOnly?: boolean;
    userComment?: Uint8Array;
    make?: string;
    model?: string;
  } = {},
) {
  const little = options.little ?? true;
  const ifd0: Entry[] = [
    entry(0x010f, ascii(options.make ?? 'SONY')),
    entry(0x0110, ascii(options.model ?? 'ILCE-7M4')),
    entry(0x0112, shorts([1], little)),
    entry(0x0131, ascii('OCMS Test')),
    entry(0x8769, longs([0], little)),
    entry(0x8825, longs([0], little)),
  ];
  const exif: Entry[] = options.apexOnly
    ? [
        entry(0x9201, rationals([[8, 1]], little, true)),
        entry(0x9202, rationals([[3, 1]], little, true)),
        entry(0x8827, shorts([800], little)),
      ]
    : [
        entry(0x829a, rationals([[1, 250]], little)),
        entry(0x829d, rationals([[28, 10]], little)),
        entry(0x8827, shorts([400], little)),
        entry(0x8822, shorts([3], little)),
        entry(0x9003, ascii('2026:12:30 14:05:09')),
        entry(0x9204, rationals([[-1, 3]], little, true)),
        entry(0x9207, shorts([5], little)),
        entry(0x9209, shorts([0x19], little)),
        entry(0x920a, rationals([[350, 10]], little)),
        entry(0xa001, shorts([1], little)),
        entry(0xa403, shorts([0], little)),
        entry(0xa405, shorts([35], little)),
        entry(0xa434, ascii('FE 35mm F1.8')),
        entry(0xa502, ascii('unknown tag is ignored')),
      ];
  if (!options.apexOnly && options.userComment) {
    exif.push(
      entry(0x9286, {
        type: 7,
        count: options.userComment.length,
        data: options.userComment,
      }),
    );
  }
  const gps: Entry[] = [
    entry(0x0001, ascii('N')),
    entry(
      0x0002,
      rationals(
        [
          [35, 1],
          [41, 1],
          [3036, 100],
        ],
        little,
      ),
    ),
    entry(0x0003, ascii('E')),
    entry(
      0x0004,
      rationals(
        [
          [139, 1],
          [46, 1],
          [135, 100],
        ],
        little,
      ),
    ),
    entry(0x0005, shorts([0], little)),
    entry(0x0006, rationals([[420, 10]], little)),
    entry(0x0011, rationals([[900, 10]], little)),
  ];
  const ifdSize = (entries: Entry[]) => 2 + entries.length * 12 + 4;
  const ifd0Offset = 8;
  const exifOffset = ifd0Offset + ifdSize(ifd0);
  const gpsOffset = exifOffset + ifdSize(exif);
  const dataOffset = gpsOffset + ifdSize(gps);
  ifd0[4] = entry(0x8769, longs([exifOffset], little));
  ifd0[5] = entry(0x8825, longs([gpsOffset], little));
  const sections = [
    { offset: ifd0Offset, entries: ifd0 },
    { offset: exifOffset, entries: exif },
    { offset: gpsOffset, entries: gps },
  ];
  const externalSize = sections
    .flatMap((section) => section.entries)
    .filter((item) => item.data.length > 4)
    .reduce((total, item) => total + item.data.length, 0);
  const bytes = new Uint8Array(dataOffset + externalSize);
  const view = new DataView(bytes.buffer);
  bytes[0] = little ? 0x49 : 0x4d;
  bytes[1] = little ? 0x49 : 0x4d;
  view.setUint16(2, 42, little);
  view.setUint32(4, ifd0Offset, little);
  let cursor = dataOffset;
  for (const section of sections) {
    view.setUint16(section.offset, section.entries.length, little);
    section.entries.forEach((item, index) => {
      const position = section.offset + 2 + index * 12;
      view.setUint16(position, item.tag, little);
      view.setUint16(position + 2, item.type, little);
      view.setUint32(position + 4, item.count, little);
      if (item.data.length <= 4) {
        bytes.set(item.data, position + 8);
      } else {
        view.setUint32(position + 8, cursor, little);
        bytes.set(item.data, cursor);
        cursor += item.data.length;
      }
    });
    view.setUint32(section.offset + 2 + section.entries.length * 12, 0, little);
  }
  return bytes;
}

function jpegWithExif(tiff: Uint8Array) {
  const length = tiff.length + 8;
  const bytes = new Uint8Array(2 + 2 + length + 2);
  bytes.set([0xff, 0xd8, 0xff, 0xe1, length >> 8, length & 0xff], 0);
  bytes.set([0x45, 0x78, 0x69, 0x66, 0, 0], 6);
  bytes.set(tiff, 12);
  bytes.set([0xff, 0xd9], bytes.length - 2);
  return bytes;
}

function pngChunk(type: string, data: Uint8Array) {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  for (let index = 0; index < type.length; index++)
    chunk[4 + index] = type.charCodeAt(index);
  chunk.set(data, 8);
  return chunk;
}

function pngWithChunks(chunks: { type: string; data: Uint8Array }[]) {
  const signature = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ]);
  const encoded = [
    pngChunk('IHDR', new Uint8Array(13)),
    ...chunks.map((chunk) => pngChunk(chunk.type, chunk.data)),
    pngChunk('IEND', new Uint8Array()),
  ];
  const total =
    signature.length + encoded.reduce((sum, chunk) => sum + chunk.length, 0);
  const bytes = new Uint8Array(total);
  bytes.set(signature, 0);
  let offset = signature.length;
  for (const chunk of encoded) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

function pngWithExif(tiff: Uint8Array) {
  return pngWithChunks([{ type: 'eXIf', data: tiff }]);
}

function latin1Bytes(text: string) {
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index++)
    bytes[index] = text.charCodeAt(index);
  return bytes;
}

function concatBytes(parts: Uint8Array[]) {
  const bytes = new Uint8Array(
    parts.reduce((sum, part) => sum + part.length, 0),
  );
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

function textChunk(keyword: string, text: string, type = 'tEXt') {
  return {
    type,
    data: concatBytes([
      latin1Bytes(keyword),
      new Uint8Array([0]),
      new TextEncoder().encode(text),
    ]),
  };
}

function itxtChunk(
  keyword: string,
  text: string,
  compressed: Uint8Array | null = null,
) {
  return {
    type: 'iTXt',
    data: concatBytes([
      latin1Bytes(keyword),
      new Uint8Array([0, compressed ? 1 : 0, 0, 0, 0]),
      compressed ?? new TextEncoder().encode(text),
    ]),
  };
}

async function deflateBytes(bytes: Uint8Array) {
  const stream = new Blob([bytes.slice()])
    .stream()
    .pipeThrough(new CompressionStream('deflate'));
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) parts.push(value);
  }
  return concatBytes(parts);
}

function webpWithExif(tiff: Uint8Array) {
  const payload = new Uint8Array(tiff.length + 6);
  payload.set([0x45, 0x78, 0x69, 0x66, 0, 0], 0);
  payload.set(tiff, 6);
  const padded = payload.length + (payload.length & 1);
  const chunk = new Uint8Array(8 + padded);
  chunk.set([0x45, 0x58, 0x49, 0x46], 0);
  new DataView(chunk.buffer).setUint32(4, payload.length, true);
  chunk.set(payload, 8);
  const header = new Uint8Array(12);
  header.set([0x52, 0x49, 0x46, 0x46], 0);
  new DataView(header.buffer).setUint32(4, 4 + chunk.length, true);
  header.set([0x57, 0x45, 0x42, 0x50], 8);
  const bytes = new Uint8Array(header.length + chunk.length);
  bytes.set(header, 0);
  bytes.set(chunk, header.length);
  return bytes;
}

describe('parseExif', () => {
  it('reads JPEG EXIF tags, GPS and derived values', () => {
    const data = parseExif(jpegWithExif(buildTiff()));
    expect(data).not.toBeNull();
    expect(data?.make).toBe('SONY');
    expect(data?.model).toBe('ILCE-7M4');
    expect(data?.lensModel).toBe('FE 35mm F1.8');
    expect(data?.software).toBe('OCMS Test');
    expect(data?.dateTimeOriginal).toBe('2026:12:30 14:05:09');
    expect(data?.fNumber).toBeCloseTo(2.8);
    expect(data?.exposureTime).toBeCloseTo(1 / 250);
    expect(data?.iso).toBe(400);
    expect(data?.focalLength).toBeCloseTo(35);
    expect(data?.focalLength35).toBe(35);
    expect(data?.exposureBias).toBeCloseTo(-1 / 3);
    expect(data?.exposureProgram).toBe(3);
    expect(data?.meteringMode).toBe(5);
    expect(data?.whiteBalance).toBe(0);
    expect(data?.colorSpace).toBe(1);
    expect(data?.gps?.latitude).toBeCloseTo(35 + 41 / 60 + 30.36 / 3600);
    expect(data?.gps?.longitude).toBeCloseTo(139 + 46 / 60 + 1.35 / 3600);
    expect(data?.gps?.altitude).toBeCloseTo(42);
    expect(data?.gps?.direction).toBeCloseTo(90);
    expect(data?.records.some((record) => record.label === '撮影日時')).toBe(
      true,
    );
    expect(data?.records.some((record) => record.label === '緯度')).toBe(true);
    expect(
      data?.records.some((record) => record.label.includes('0xA502')),
    ).toBe(false);
  });

  it('decodes EXIF UserComment and A1111 parameters', async () => {
    const parameters =
      'a quiet street\nNegative prompt: blurry\nSteps: 20, Sampler: Euler a, CFG scale: 6.5, Seed: 777, Size: 640x480, Model: model.safetensors';
    const comment = new Uint8Array(8 + parameters.length * 2);
    comment.set([0x55, 0x4e, 0x49, 0x43, 0x4f, 0x44, 0x45, 0]);
    for (let index = 0; index < parameters.length; index++) {
      const code = parameters.charCodeAt(index);
      comment[8 + index * 2] = code >> 8;
      comment[8 + index * 2 + 1] = code & 0xff;
    }
    const tiff = buildTiff({ userComment: comment });
    expect(parseExif(tiff)?.userComment).toBe(parameters);
    const metadata = await parseImageMetadata(
      pngWithChunks([{ type: 'eXIf', data: tiff }]),
    );
    expect(metadata.generation?.source).toBe('automatic1111');
    expect(metadata.generation?.prompt).toBe('a quiet street');
    expect(metadata.generation?.negativePrompt).toBe('blurry');
    expect(metadata.exif?.userComment).toBeUndefined();
    expect(
      metadata.exif?.records.some((r) => r.label === 'ユーザーコメント'),
    ).toBe(false);
  });

  it('parses big-endian TIFF and APEX fallbacks', () => {
    const data = parseExif(buildTiff({ little: false, apexOnly: true }));
    expect(data?.make).toBe('SONY');
    expect(data?.exposureTime).toBeCloseTo(2 ** -8);
    expect(data?.fNumber).toBeCloseTo(2 ** 1.5);
    expect(data?.iso).toBe(800);
  });

  it('reads PNG eXIf and WebP EXIF chunks', () => {
    const tiff = buildTiff();
    expect(parseExif(pngWithExif(tiff))?.model).toBe('ILCE-7M4');
    expect(parseExif(webpWithExif(tiff))?.model).toBe('ILCE-7M4');
  });

  it('returns null for malformed data and images without EXIF', () => {
    const jpeg = jpegWithExif(buildTiff());
    expect(parseExif(jpeg.slice(0, jpeg.length - 80))).toBeNull();
    expect(parseExif(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toBeNull();
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    expect(parseExif(png)).toBeNull();
  });
});

describe('embedded metadata', () => {
  const xmp = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/">
      <xmp:CreatorTool>VRChat</xmp:CreatorTool>
      <xmp:Author>Aoi &amp; Friends</xmp:Author>
      <xmp:CreateDate>2025-10-05T00:16:24.4735510-04:00</xmp:CreateDate>
    </rdf:Description>
    <rdf:Description xmlns:vrc="http://ns.vrchat.com/vrc/1.0/">
      <vrc:WorldID>wrld_test</vrc:WorldID>
      <vrc:WorldDisplayName>テストワールド</vrc:WorldDisplayName>
      <vrc:AuthorID>usr_author</vrc:AuthorID>
      <vrc:InstanceID>wrld_test:12345~private(usr_author)~region(jp)</vrc:InstanceID>
    </rdf:Description>
  </rdf:RDF></x:xmpmeta>`;
  const vrcx = JSON.stringify({
    application: 'VRCX',
    version: 1,
    author: { id: 'usr_author', displayName: 'Aoi' },
    world: {
      name: 'テストワールド',
      id: 'wrld_test',
      instanceId: 'wrld_test:12345~private(usr_author)~region(jp)',
    },
    players: [
      { id: 'usr_author', displayName: 'Aoi' },
      { id: 'usr_friend', displayName: 'Ren' },
    ],
  });

  it('reads VRChat XMP and VRCX JSON PNG metadata', async () => {
    const xmpOnly = await parseImageMetadata(
      pngWithChunks([itxtChunk('XML:com.adobe.xmp', xmp)]),
    );
    expect(xmpOnly.vrc).toMatchObject({
      source: 'vrchat',
      authorId: 'usr_author',
      authorName: 'Aoi & Friends',
      worldId: 'wrld_test',
      worldName: 'テストワールド',
      createdAt: '2025-10-05T00:16:24.4735510-04:00',
      creatorTool: 'VRChat',
      players: [],
    });
    expect(describeVrcInstance(xmpOnly.vrc?.instanceId)).toEqual({
      access: 'プライベート',
      region: '日本',
      ageGate: false,
      canRequestInvite: false,
      groupAccess: undefined,
    });

    const vrcxOnly = await parseImageMetadata(
      pngWithChunks([textChunk('Description', vrcx)]),
    );
    expect(vrcxOnly.vrc?.source).toBe('vrcx');
    expect(vrcxOnly.vrc?.authorName).toBe('Aoi');
    expect(vrcxOnly.vrc?.players).toHaveLength(2);
    expect(vrcxOnly.vrc?.players[1]).toEqual({
      id: 'usr_friend',
      displayName: 'Ren',
    });

    const both = await parseImageMetadata(
      pngWithChunks([
        textChunk('Description', vrcx),
        itxtChunk('XML:com.adobe.xmp', xmp),
      ]),
    );
    expect(both.vrc?.source).toBe('both');
    expect(both.vrc?.createdAt).toBe('2025-10-05T00:16:24.4735510-04:00');
    expect(both.vrc?.players).toHaveLength(2);
    expect(both.text).toEqual([]);
  });

  it('describes VRChat instance flags', () => {
    expect(
      describeVrcInstance(
        'wrld_1:123~hidden(usr_owner)~region(us)~groupAccessType(members)~ageGate~canRequestInvite',
      ),
    ).toEqual({
      access: 'フレンド+',
      region: 'アメリカ',
      groupAccess: 'グループメンバー限定',
      ageGate: true,
      canRequestInvite: true,
    });
    expect(describeVrcInstance('wrld_1:123~region(eu)')?.access).toBe(
      'パブリック',
    );
    expect(
      describeVrcInstance('wrld_1:123~group(grp_x)~region(jp)'),
    ).toMatchObject({
      access: 'グループ',
      region: '日本',
    });
    expect(describeVrcInstance()).toBeNull();
  });

  it('reads ComfyUI prompt and workflow from PNG text chunks', async () => {
    const prompt = {
      '1': {
        class_type: 'CheckpointLoaderSimple',
        inputs: { ckpt_name: 'dreamshaper.safetensors' },
      },
      '2': {
        class_type: 'CLIPTextEncode',
        inputs: { text: 'masterpiece, sunset' },
      },
      '3': { class_type: 'CLIPTextEncode', inputs: { text: 'blurry' } },
      '4': {
        class_type: 'EmptyLatentImage',
        inputs: { width: 832, height: 1216, batch_size: 1 },
      },
      '5': {
        class_type: 'KSampler',
        inputs: {
          seed: 12345,
          steps: 28,
          cfg: 7.5,
          sampler_name: 'euler',
          scheduler: 'karras',
          denoise: 1,
          model: ['1', 0],
          positive: ['2', 0],
          negative: ['3', 0],
          latent_image: ['4', 0],
        },
      },
      '6': {
        class_type: 'LoraLoader',
        inputs: { lora_name: 'detail.safetensors' },
      },
    };
    const workflow = {
      nodes: [
        { id: 1, type: 'KSampler' },
        { id: 2, type: 'CLIPTextEncode' },
      ],
      links: [],
    };
    const promptText = JSON.stringify(prompt).replace(
      '"seed":12345',
      '"seed":1234567890123456789',
    );
    const compressed = await deflateBytes(new TextEncoder().encode(promptText));
    const metadata = await parseImageMetadata(
      pngWithChunks([
        itxtChunk('prompt', '', compressed),
        textChunk('workflow', JSON.stringify(workflow)),
        textChunk('Software', 'ComfyUI'),
      ]),
    );
    expect(metadata.generation).toMatchObject({
      source: 'comfyui',
      label: 'ComfyUI',
      prompt: 'masterpiece, sunset',
      negativePrompt: 'blurry',
      model: 'dreamshaper.safetensors',
      sampler: 'euler',
      scheduler: 'karras',
      steps: 28,
      cfg: 7.5,
      seed: '1234567890123456789',
      width: 832,
      height: 1216,
      denoise: 1,
    });
    expect(metadata.generation?.models).toEqual([
      'dreamshaper.safetensors',
      'detail.safetensors',
    ]);
    expect(metadata.generation?.nodes).toEqual({
      total: 6,
      types: [
        'CheckpointLoaderSimple',
        'CLIPTextEncode',
        'EmptyLatentImage',
        'KSampler',
        'LoraLoader',
      ],
    });
    expect(metadata.generation?.raw.map((item) => item.label)).toEqual([
      'prompt',
      'workflow',
    ]);
    expect(metadata.text).toEqual([{ keyword: 'Software', text: 'ComfyUI' }]);
  });

  it('reads ComfyUI prompt and workflow stored in WebP EXIF Make/Model', async () => {
    const prompt = {
      '1': { class_type: 'CLIPTextEncode', inputs: { text: 'a cat' } },
      '2': {
        class_type: 'KSampler',
        inputs: {
          seed: 7,
          steps: 20,
          cfg: 6,
          sampler_name: 'euler',
          scheduler: 'normal',
          positive: ['1', 0],
        },
      },
    };
    const workflow = {
      nodes: [
        { id: 1, type: 'CLIPTextEncode' },
        { id: 2, type: 'KSampler' },
      ],
    };
    const metadata = await parseImageMetadata(
      webpWithExif(
        buildTiff({
          make: JSON.stringify(workflow),
          model: JSON.stringify(prompt),
        }),
      ),
    );
    expect(metadata.generation).toMatchObject({
      source: 'comfyui',
      prompt: 'a cat',
      steps: 20,
      cfg: 6,
      sampler: 'euler',
      scheduler: 'normal',
      seed: '7',
    });
    expect(metadata.generation?.nodes?.total).toBe(2);
    expect(metadata.exif?.make).toBeUndefined();
    expect(metadata.exif?.model).toBeUndefined();
    expect(
      metadata.exif?.records.some(
        (record) => record.label === 'メーカー' || record.label === 'モデル',
      ),
    ).toBe(false);
  });

  it('reads A1111 text parameters and generic JSON parameters', async () => {
    const parameters = [
      'masterpiece, sunset',
      'Negative prompt: blurry, lowres',
      'Steps: 28, Sampler: DPM++ 2M Karras, Schedule type: Karras, CFG scale: 7, Seed: 424242, Size: 512x768, Model hash: abcd1234, Model: sd_xl_base, Clip skip: 2',
    ].join('\n');
    const a1111 = await parseImageMetadata(
      pngWithChunks([textChunk('parameters', parameters)]),
    );
    expect(a1111.generation).toMatchObject({
      source: 'automatic1111',
      label: 'Stable Diffusion WebUI',
      prompt: 'masterpiece, sunset',
      negativePrompt: 'blurry, lowres',
      steps: 28,
      sampler: 'DPM++ 2M Karras',
      scheduler: 'Karras',
      cfg: 7,
      seed: '424242',
      width: 512,
      height: 768,
      model: 'sd_xl_base',
    });
    expect(a1111.generation?.extras).toContainEqual({
      label: 'Clip skip',
      value: '2',
    });

    const swarm = await parseImageMetadata(
      pngWithChunks([
        textChunk(
          'parameters',
          JSON.stringify({
            sui_image_params: {
              prompt: 'a red fox',
              negative_prompt: 'text',
              steps: 20,
              cfg_scale: 5,
              seed: 99,
              width: 1024,
              height: 1024,
              sampler: 'euler',
              model: 'sdxl.safetensors',
            },
          }),
        ),
      ]),
    );
    expect(swarm.generation).toMatchObject({
      source: 'generic',
      prompt: 'a red fox',
      negativePrompt: 'text',
      steps: 20,
      cfg: 5,
      seed: '99',
      width: 1024,
      height: 1024,
      sampler: 'euler',
      model: 'sdxl.safetensors',
    });
  });
});

describe('EXIF formatting', () => {
  it('formats exposure values and dates', () => {
    expect(formatAperture(2.8)).toBe('f/2.8');
    expect(formatAperture(8)).toBe('f/8');
    expect(formatAperture()).toBe('—');
    expect(formatShutter(1 / 250)).toBe('1/250 s');
    expect(formatShutter(2.5)).toBe('2.5 s');
    expect(formatExposureBias(1 / 3)).toBe('+0.3 EV');
    expect(formatExposureBias(0)).toBe('0 EV');
    expect(formatExifDate('2026:12:30 14:05:09')).toEqual({
      date: '2026年12月30日',
      time: '14:05:09',
      weekday: '(水)',
    });
    expect(formatExifDate('invalid')).toBeNull();
  });

  it('labels settings and computes field of view', () => {
    expect(orientationLabel(6)).toBe('反転して90°回転');
    expect(flashLabel(0x19)).toBe('自動発光');
    expect(flashLabel(0x10)).toBe('非発光');
    expect(fieldOfViewDegrees(35)).toBeCloseTo(54.43, 1);
    expect(fieldOfViewDegrees()).toBeUndefined();
    expect(supportsMetadata('image/jpeg')).toBe(true);
    expect(supportsMetadata('image/gif')).toBe(false);
  });

  it('requests only the metadata prefix range', async () => {
    const original = globalThis.fetch;
    const calls: { url: string; init?: RequestInit }[] = [];
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      calls.push({ url: String(input), init });
      return new Response(jpegWithExif(buildTiff()), { status: 206 });
    }) as typeof fetch;
    try {
      const data = await loadImageMetadata('asset-id');
      expect(data.exif?.model).toBe('ILCE-7M4');
      expect(calls[0].url).toBe('/api/v1/assets/asset-id/content');
      const headers = calls[0].init?.headers as
        | Record<string, string>
        | undefined;
      expect(headers?.Range).toBe('bytes=0-2097151');
    } finally {
      globalThis.fetch = original;
    }
  });
});
