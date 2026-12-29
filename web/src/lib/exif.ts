export type ExifRecordGroup = 'image' | 'exposure' | 'gps' | 'other';

export type ExifRecord = {
  group: ExifRecordGroup;
  label: string;
  value: string;
};

export type ExifGps = {
  latitude?: number;
  longitude?: number;
  altitude?: number;
  direction?: number;
  timestamp?: string;
};

export type ExifData = {
  make?: string;
  model?: string;
  lensMake?: string;
  lensModel?: string;
  dateTimeOriginal?: string;
  dateTime?: string;
  offsetTimeOriginal?: string;
  userComment?: string;
  exposureTime?: number;
  fNumber?: number;
  iso?: number;
  exposureProgram?: number;
  exposureBias?: number;
  meteringMode?: number;
  flash?: number;
  whiteBalance?: number;
  exposureMode?: number;
  focalLength?: number;
  focalLength35?: number;
  orientation?: number;
  colorSpace?: number;
  imageWidth?: number;
  imageHeight?: number;
  xResolution?: number;
  yResolution?: number;
  resolutionUnit?: number;
  software?: string;
  artist?: string;
  copyright?: string;
  bodySerial?: string;
  lensSerial?: string;
  gps?: ExifGps;
  records: ExifRecord[];
};

export type MetadataText = {
  keyword: string;
  text: string;
};

export type VrcPlayer = {
  id?: string;
  displayName?: string;
};

export type VrcMetadata = {
  source: 'vrcx' | 'vrchat' | 'both';
  authorId?: string;
  authorName?: string;
  worldId?: string;
  worldName?: string;
  instanceId?: string;
  createdAt?: string;
  creatorTool?: string;
  players: VrcPlayer[];
};

export type GenerationMetadata = {
  source: 'comfyui' | 'automatic1111' | 'invokeai' | 'generic';
  label: string;
  prompt?: string;
  negativePrompt?: string;
  model?: string;
  models: string[];
  sampler?: string;
  scheduler?: string;
  steps?: number;
  cfg?: number;
  seed?: string;
  width?: number;
  height?: number;
  denoise?: number;
  nodes?: { total: number; types: string[] };
  extras: { label: string; value: string }[];
  raw: { label: string; text: string }[];
};

export type ImageMetadata = {
  exif: ExifData | null;
  vrc: VrcMetadata | null;
  generation: GenerationMetadata | null;
  text: MetadataText[];
};

type TagValue = {
  type: number;
  count: number;
  numbers?: number[];
  rationals?: [number, number][];
  text?: string;
  bytes?: Uint8Array;
};

type Ifd = Map<number, TagValue>;

const TYPE_SIZES: Record<number, number> = {
  1: 1,
  2: 1,
  3: 2,
  4: 4,
  5: 8,
  6: 1,
  7: 1,
  8: 2,
  9: 4,
  10: 8,
  11: 4,
  12: 8,
  13: 4,
};

const POINTER_TAGS = new Set([0x8769, 0x8825, 0xa005]);
const SKIPPED_TAGS = new Set([0x927c]);

const TAG_LABELS = new Map<number, string>([
  [0x0100, '画像幅'],
  [0x0101, '画像高さ'],
  [0x010e, '画像説明'],
  [0x010f, 'メーカー'],
  [0x0110, 'モデル'],
  [0x0112, '向き'],
  [0x011a, 'X解像度'],
  [0x011b, 'Y解像度'],
  [0x0128, '解像度単位'],
  [0x0131, 'ソフトウェア'],
  [0x0132, '更新日時'],
  [0x013b, '作者'],
  [0x0213, 'YCbCr配置'],
  [0x8298, '著作権'],
  [0x829a, '露出時間'],
  [0x829d, '絞り値'],
  [0x8822, '露出プログラム'],
  [0x8827, 'ISO感度'],
  [0x8832, '推奨露出指数'],
  [0x8833, 'ISO感度'],
  [0x9003, '撮影日時'],
  [0x9004, 'デジタル化日時'],
  [0x9010, 'オフセット時刻'],
  [0x9011, 'オフセット時刻（撮影）'],
  [0x9012, 'オフセット時刻（デジタル）'],
  [0x9201, 'シャッタースピード'],
  [0x9202, '絞り値（APEX）'],
  [0x9203, '輝度'],
  [0x9204, '露出補正'],
  [0x9205, '最大絞り値'],
  [0x9207, '測光方式'],
  [0x9208, '光源'],
  [0x9209, 'フラッシュ'],
  [0x920a, '焦点距離'],
  [0x9214, '被写体領域'],
  [0x9286, 'ユーザーコメント'],
  [0x9290, 'サブ秒（更新）'],
  [0x9291, 'サブ秒（撮影）'],
  [0x9292, 'サブ秒（デジタル）'],
  [0xa001, '色空間'],
  [0xa002, '画像幅（Exif）'],
  [0xa003, '画像高さ（Exif）'],
  [0xa20e, '焦点面X解像度'],
  [0xa20f, '焦点面Y解像度'],
  [0xa210, '焦点面解像度単位'],
  [0xa217, 'センサー方式'],
  [0xa300, 'ファイルソース'],
  [0xa301, 'シーンタイプ'],
  [0xa401, 'カスタムレンダリング'],
  [0xa402, '露出モード'],
  [0xa403, 'ホワイトバランス'],
  [0xa404, 'デジタルズーム'],
  [0xa405, '35mm換算焦点距離'],
  [0xa406, 'シーンキャプチャタイプ'],
  [0xa408, 'コントラスト'],
  [0xa409, '彩度'],
  [0xa40a, 'シャープネス'],
  [0xa431, 'ボディシリアル'],
  [0xa432, 'レンズ仕様'],
  [0xa433, 'レンズメーカー'],
  [0xa434, 'レンズモデル'],
  [0xa435, 'レンズシリアル'],
]);

const GPS_LABELS = new Map<number, string>([
  [0x0000, 'GPSバージョン'],
  [0x0001, '緯度方向'],
  [0x0002, '緯度'],
  [0x0003, '経度方向'],
  [0x0004, '経度'],
  [0x0005, '高度基準'],
  [0x0006, '高度'],
  [0x0007, 'GPS時刻'],
  [0x0008, 'GPS衛星'],
  [0x000d, 'GPS速度'],
  [0x0010, '進行方向基準'],
  [0x0011, '進行方向'],
  [0x001d, 'GPS日付'],
  [0x001e, '測位状態'],
]);

class TiffReader {
  private readonly bytes: Uint8Array;
  private readonly view: DataView;
  private readonly base: number;
  private little = true;

  constructor(bytes: Uint8Array, base: number) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.base = base;
  }

  private require(absolute: number, size: number) {
    if (
      !Number.isInteger(absolute) ||
      !Number.isInteger(size) ||
      size < 0 ||
      absolute < 0 ||
      absolute + size > this.bytes.length
    ) {
      throw new Error('EXIF data is truncated');
    }
  }

  private u16(absolute: number) {
    this.require(absolute, 2);
    return this.view.getUint16(absolute, this.little);
  }

  private u32(absolute: number) {
    this.require(absolute, 4);
    return this.view.getUint32(absolute, this.little);
  }

  private i16(absolute: number) {
    this.require(absolute, 2);
    return this.view.getInt16(absolute, this.little);
  }

  private i32(absolute: number) {
    this.require(absolute, 4);
    return this.view.getInt32(absolute, this.little);
  }

  readHeader(): number {
    this.require(this.base, 8);
    const order = String.fromCharCode(
      this.bytes[this.base],
      this.bytes[this.base + 1],
    );
    if (order === 'II') this.little = true;
    else if (order === 'MM') this.little = false;
    else throw new Error('Unsupported TIFF byte order');
    if (this.u16(this.base + 2) !== 42)
      throw new Error('Unsupported TIFF magic');
    return this.u32(this.base + 4);
  }

  readIfd(relativeOffset: number, seen: Set<number>): Ifd {
    const tags: Ifd = new Map();
    if (seen.has(relativeOffset) || seen.size > 8) return tags;
    seen.add(relativeOffset);
    this.require(this.base + relativeOffset, 2);
    const count = this.u16(this.base + relativeOffset);
    if (count > 512) throw new Error('Unexpectedly large IFD');
    const entries = this.base + relativeOffset + 2;
    this.require(entries, count * 12 + 4);
    for (let index = 0; index < count; index++) {
      const entry = entries + index * 12;
      const tag = this.u16(entry);
      if (SKIPPED_TAGS.has(tag)) continue;
      const type = this.u16(entry + 2);
      const valueCount = this.u32(entry + 4);
      const unit = TYPE_SIZES[type];
      if (!unit || valueCount === 0) continue;
      const total = valueCount * unit;
      if (!Number.isSafeInteger(total) || total > this.bytes.length) continue;
      const valueOffset =
        total <= 4 ? entry + 8 : this.base + this.u32(entry + 8);
      this.require(valueOffset, total);
      const value = this.readValue(type, valueCount, valueOffset, total);
      if (value) tags.set(tag, value);
    }
    return tags;
  }

  private readValue(
    type: number,
    count: number,
    offset: number,
    total: number,
  ): TagValue | null {
    if (type === 2) {
      const bytes = this.bytes.subarray(offset, offset + total);
      const end = bytes.indexOf(0);
      const slice = end >= 0 ? bytes.subarray(0, end) : bytes;
      let text = '';
      const limit = Math.min(slice.length, 1024 * 1024);
      for (let index = 0; index < limit; index++)
        text += String.fromCharCode(slice[index]);
      return { type, count, text };
    }
    if (type === 7) {
      if (count > 1024 * 1024) return null;
      const bytes = this.bytes.slice(offset, offset + total);
      return {
        type,
        count,
        bytes,
        numbers: count <= 4096 ? Array.from(bytes) : undefined,
      };
    }
    if (type === 5 || type === 10) {
      if (count > 4096) return null;
      const rationals: [number, number][] = [];
      for (let index = 0; index < count; index++) {
        const pos = offset + index * 8;
        const numerator = type === 5 ? this.u32(pos) : this.i32(pos);
        const denominator = type === 5 ? this.u32(pos + 4) : this.i32(pos + 4);
        rationals.push([numerator, denominator]);
      }
      return { type, count, rationals };
    }
    if (type === 11 || type === 12) {
      if (count > 512) return null;
      const numbers: number[] = [];
      for (let index = 0; index < count; index++) {
        const pos = offset + index * unitSize(type);
        numbers.push(
          type === 11
            ? this.view.getFloat32(pos, this.little)
            : this.view.getFloat64(pos, this.little),
        );
      }
      return { type, count, numbers };
    }
    if (count > 4096) return null;
    const numbers: number[] = [];
    for (let index = 0; index < count; index++) {
      const pos = offset + index * unitSize(type);
      if (type === 1) numbers.push(this.bytes[pos]);
      else if (type === 6) numbers.push(this.view.getInt8(pos));
      else if (type === 3) numbers.push(this.u16(pos));
      else if (type === 8) numbers.push(this.i16(pos));
      else if (type === 4 || type === 13) numbers.push(this.u32(pos));
      else if (type === 9) numbers.push(this.i32(pos));
    }
    return { type, count, numbers };
  }
}

function unitSize(type: number) {
  return TYPE_SIZES[type] ?? 1;
}

function numberOf(ifd: Ifd, tag: number): number | undefined {
  const value = ifd.get(tag)?.numbers?.[0];
  return value !== undefined && Number.isFinite(value) ? value : undefined;
}

function rationalOf(ifd: Ifd, tag: number): number | undefined {
  const pair = ifd.get(tag)?.rationals?.[0];
  if (!pair || pair[1] === 0) return undefined;
  const result = pair[0] / pair[1];
  return Number.isFinite(result) ? result : undefined;
}

function rationalsOf(ifd: Ifd, tag: number): [number, number][] | undefined {
  const pairs = ifd.get(tag)?.rationals;
  return pairs && pairs.length > 0 ? pairs : undefined;
}

function cleanText(text: string, limit = 512) {
  let result = '';
  let space = false;
  for (const character of text) {
    const code = character.charCodeAt(0);
    if (code < 0x20 || code === 0x7f || /\s/.test(character)) {
      space = result.length > 0;
      continue;
    }
    if (space) {
      result += ' ';
      space = false;
    }
    result += character;
    if (result.length >= limit) break;
  }
  return result.slice(0, limit);
}

function textOf(ifd: Ifd, tag: number, limit = 512): string | undefined {
  const text = ifd.get(tag)?.text;
  if (!text) return undefined;
  return cleanText(text, limit) || undefined;
}

function dmsOf(pairs: [number, number][] | undefined): number | undefined {
  if (!pairs || pairs.length === 0) return undefined;
  let total = 0;
  for (let index = 0; index < Math.min(3, pairs.length); index++) {
    const [numerator, denominator] = pairs[index];
    if (denominator === 0) return undefined;
    total += numerator / denominator / 60 ** index;
  }
  return Number.isFinite(total) ? total : undefined;
}

function isUint8Array(value: ArrayBuffer | Uint8Array): value is Uint8Array {
  return value instanceof Uint8Array;
}

function matchesAt(bytes: Uint8Array, offset: number, expected: string) {
  if (offset < 0 || offset + expected.length > bytes.length) return false;
  for (let index = 0; index < expected.length; index++)
    if (bytes[offset + index] !== expected.charCodeAt(index)) return false;
  return true;
}

function jpegExifOffset(bytes: Uint8Array): number | null {
  if (!matchesAt(bytes, 0, String.fromCharCode(0xff, 0xd8, 0xff))) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 2;
  while (pos + 4 <= bytes.length) {
    if (bytes[pos] !== 0xff) break;
    while (pos < bytes.length && bytes[pos] === 0xff) pos++;
    if (pos >= bytes.length) break;
    const marker = bytes[pos];
    pos++;
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (pos + 2 > bytes.length) break;
    const length = view.getUint16(pos, false);
    if (length < 2) break;
    const data = pos + 2;
    const end = pos + length;
    if (marker === 0xe1 && matchesAt(bytes, data, 'Exif\u0000\u0000'))
      return data + 6;
    if (end > bytes.length) break;
    pos = end;
  }
  return null;
}

function pngExifOffset(bytes: Uint8Array): number | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!signature.every((value, index) => bytes[index] === value)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 8;
  while (pos + 12 <= bytes.length) {
    const length = view.getUint32(pos, false);
    if (length > 0x7fffffff) break;
    const type = String.fromCharCode(
      bytes[pos + 4],
      bytes[pos + 5],
      bytes[pos + 6],
      bytes[pos + 7],
    );
    const data = pos + 8;
    const end = data + length;
    if (end + 4 > bytes.length) break;
    if (type === 'eXIf') return data;
    if (type === 'IEND') break;
    pos = end + 4;
  }
  return null;
}

function webpExifOffset(bytes: Uint8Array): number | null {
  if (
    bytes.length < 12 ||
    !matchesAt(bytes, 0, 'RIFF') ||
    !matchesAt(bytes, 8, 'WEBP')
  )
    return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 12;
  while (pos + 8 <= bytes.length) {
    const fourcc = String.fromCharCode(
      bytes[pos],
      bytes[pos + 1],
      bytes[pos + 2],
      bytes[pos + 3],
    );
    const size = view.getUint32(pos + 4, true);
    const data = pos + 8;
    if (data + size > bytes.length) break;
    if (fourcc === 'EXIF') {
      if (matchesAt(bytes, data, 'Exif\u0000\u0000')) return data + 6;
      return data;
    }
    pos = data + size + (size & 1);
  }
  return null;
}

function parseTiff(bytes: Uint8Array, offset: number): ExifData | null {
  const reader = new TiffReader(bytes, offset);
  const ifd0Offset = reader.readHeader();
  const seen = new Set<number>();
  const ifd0 = reader.readIfd(ifd0Offset, seen);
  const exifOffset = numberOf(ifd0, 0x8769);
  const exif = exifOffset
    ? reader.readIfd(exifOffset, seen)
    : new Map<number, TagValue>();
  const gpsOffset = numberOf(ifd0, 0x8825);
  const gpsIfd = gpsOffset
    ? reader.readIfd(gpsOffset, seen)
    : new Map<number, TagValue>();

  const data: ExifData = { records: [] };
  data.make = textOf(ifd0, 0x010f, 1024 * 1024);
  data.model = textOf(ifd0, 0x0110, 1024 * 1024);
  data.software = textOf(ifd0, 0x0131);
  data.artist = textOf(ifd0, 0x013b);
  data.copyright = textOf(ifd0, 0x8298);
  data.dateTime = textOf(ifd0, 0x0132);
  data.orientation = numberOf(ifd0, 0x0112);
  data.xResolution = rationalOf(ifd0, 0x011a);
  data.yResolution = rationalOf(ifd0, 0x011b);
  data.resolutionUnit = numberOf(ifd0, 0x0128);
  data.imageWidth = numberOf(exif, 0xa002) ?? numberOf(ifd0, 0x0100);
  data.imageHeight = numberOf(exif, 0xa003) ?? numberOf(ifd0, 0x0101);

  data.lensMake = textOf(exif, 0xa433);
  data.lensModel = textOf(exif, 0xa434);
  data.userComment = decodeUserComment(exif.get(0x9286)?.bytes);
  data.dateTimeOriginal = textOf(exif, 0x9003) ?? data.dateTime;
  data.offsetTimeOriginal = textOf(exif, 0x9011) ?? textOf(exif, 0x9010);
  data.colorSpace = numberOf(exif, 0xa001);
  data.exposureProgram = numberOf(exif, 0x8822);
  data.exposureMode = numberOf(exif, 0xa402);
  data.meteringMode = numberOf(exif, 0x9207);
  data.whiteBalance = numberOf(exif, 0xa403);
  data.flash = numberOf(exif, 0x9209);
  data.iso =
    numberOf(exif, 0x8827) ?? numberOf(exif, 0x8833) ?? numberOf(exif, 0x8832);
  data.bodySerial = textOf(exif, 0xa431);
  data.lensSerial = textOf(exif, 0xa435);

  data.focalLength = rationalOf(exif, 0x920a);
  data.focalLength35 = numberOf(exif, 0xa405);
  data.exposureBias = rationalOf(exif, 0x9204);
  let exposureTime = rationalOf(exif, 0x829a);
  if (exposureTime === undefined) {
    const apex = rationalOf(exif, 0x9201);
    if (apex !== undefined && apex > -20 && apex < 30)
      exposureTime = 2 ** -apex;
  }
  data.exposureTime = exposureTime;
  let fNumber = rationalOf(exif, 0x829d);
  if (fNumber === undefined) {
    const apex = rationalOf(exif, 0x9202);
    if (apex !== undefined && apex > 0 && apex < 20) fNumber = 2 ** (apex / 2);
  }
  data.fNumber = fNumber;

  const latitude = dmsOf(rationalsOf(gpsIfd, 0x0002));
  const longitude = dmsOf(rationalsOf(gpsIfd, 0x0004));
  const gps: ExifGps = {};
  if (latitude !== undefined && latitude <= 90)
    gps.latitude = /^s/i.test(textOf(gpsIfd, 0x0001) ?? '')
      ? -latitude
      : latitude;
  if (longitude !== undefined && longitude <= 180)
    gps.longitude = /^w/i.test(textOf(gpsIfd, 0x0003) ?? '')
      ? -longitude
      : longitude;
  const altitude = rationalOf(gpsIfd, 0x0006);
  if (altitude !== undefined)
    gps.altitude = numberOf(gpsIfd, 0x0005) === 1 ? -altitude : altitude;
  gps.direction = rationalOf(gpsIfd, 0x0011);
  const gpsTime = rationalsOf(gpsIfd, 0x0007);
  const gpsDate = textOf(gpsIfd, 0x001d);
  if (gpsTime && gpsDate) {
    const [hours, minutes, seconds] = gpsTime.map(([n, d]) =>
      d === 0 ? 0 : n / d,
    );
    const pad = (value: number) => String(Math.round(value)).padStart(2, '0');
    gps.timestamp = `${gpsDate.replaceAll(':', '-')} ${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  if (
    gps.latitude !== undefined ||
    gps.longitude !== undefined ||
    gps.altitude !== undefined ||
    gps.direction !== undefined
  )
    data.gps = gps;

  data.records = collectRecords(ifd0, exif, gpsIfd);
  return hasExifContent(data) ? data : null;
}

function hasExifContent(data: ExifData): boolean {
  return Boolean(
    data.make ||
      data.model ||
      data.lensModel ||
      data.dateTimeOriginal ||
      data.exposureTime !== undefined ||
      data.fNumber !== undefined ||
      data.iso !== undefined ||
      data.focalLength !== undefined ||
      data.focalLength35 !== undefined ||
      data.gps ||
      data.records.length > 0,
  );
}

function collectRecords(ifd0: Ifd, exif: Ifd, gps: Ifd): ExifRecord[] {
  const records: ExifRecord[] = [];
  const seen = new Set<string>();
  const add = (group: ExifRecordGroup, label: string, value?: string) => {
    if (!value) return;
    const key = `${group}:${label}`;
    if (seen.has(key)) return;
    seen.add(key);
    records.push({ group, label, value });
  };
  const visit = (
    group: ExifRecordGroup,
    labels: Map<number, string>,
    tags: Ifd,
  ) => {
    for (const [tag, value] of tags) {
      if (POINTER_TAGS.has(tag) || SKIPPED_TAGS.has(tag)) continue;
      const label = labels.get(tag);
      if (!label) continue;
      add(group, label, formatRecordValue(tag, value, tags));
    }
  };
  visit('image', TAG_LABELS, ifd0);
  visit('exposure', TAG_LABELS, exif);
  visit('gps', GPS_LABELS, gps);
  return records;
}

function decodeUserComment(bytes?: Uint8Array) {
  if (!bytes || bytes.length === 0) return undefined;
  const prefix = String.fromCharCode(...bytes.subarray(0, 8));
  let body = bytes;
  let encoding = 'utf-8';
  if (prefix === 'ASCII\0\0\0') body = bytes.subarray(8);
  else if (prefix === 'UNICODE\0') {
    body = bytes.subarray(8);
    if (body.length >= 2 && body[0] === 0xfe && body[1] === 0xff) {
      body = body.subarray(2);
      encoding = 'utf-16be';
    } else if (body.length >= 2 && body[0] === 0xff && body[1] === 0xfe) {
      body = body.subarray(2);
      encoding = 'utf-16le';
    } else encoding = 'utf-16be';
  } else if (prefix.startsWith('\0\0\0\0\0\0\0\0')) body = bytes.subarray(8);
  try {
    const decoded = new TextDecoder(encoding).decode(body);
    const cleaned = decoded
      .replaceAll('\u0000', '')
      .replaceAll('\r\n', '\n')
      .trim();
    return cleaned ? cleaned.slice(0, 1024 * 1024) : undefined;
  } catch {
    return undefined;
  }
}

function formatRecordValue(tag: number, value: TagValue, tags: Ifd) {
  if (value.text !== undefined) {
    const cleaned = cleanText(value.text);
    return cleaned || undefined;
  }
  if (tag === 0x9286) {
    const comment = decodeUserComment(value.bytes);
    return comment ? cleanText(comment, 512) : undefined;
  }
  if (tag === 0x829a) return formatShutter(rationalOf(tags, tag));
  if (tag === 0x829d) return formatAperture(rationalOf(tags, tag));
  if (tag === 0x9204) return formatExposureBias(rationalOf(tags, tag));
  if (tag === 0x920a) return formatFocal(rationalOf(tags, tag));
  if (tag === 0xa405 && value.numbers) return `${value.numbers[0]} mm`;
  if (tag === 0x8827 || tag === 0x8832 || tag === 0x8833)
    return value.numbers?.[0] !== undefined
      ? `ISO ${formatNumber(value.numbers[0])}`
      : undefined;
  if (tag === 0x0112 && value.numbers)
    return orientationLabel(value.numbers[0]);
  if (tag === 0x8822 && value.numbers)
    return exposureProgramLabel(value.numbers[0]);
  if (tag === 0x9207 && value.numbers)
    return meteringModeLabel(value.numbers[0]);
  if (tag === 0x9209 && value.numbers) return flashLabel(value.numbers[0]);
  if (tag === 0xa403 && value.numbers)
    return whiteBalanceLabel(value.numbers[0]);
  if (tag === 0xa402 && value.numbers)
    return exposureModeLabel(value.numbers[0]);
  if (tag === 0xa001 && value.numbers) return colorSpaceLabel(value.numbers[0]);
  if ((tag === 0x0128 || tag === 0xa210) && value.numbers)
    return resolutionUnitLabel(value.numbers[0]);
  if (tag === 0x0002 || tag === 0x0004) {
    if (value.rationals) return formatDms(value.rationals);
    return undefined;
  }
  if (tag === 0x0005 && value.numbers)
    return value.numbers[0] === 1 ? '海面下' : '海面上';
  if (tag === 0x0006) {
    const altitude = rationalOf(tags, 0x0006);
    if (altitude === undefined) return undefined;
    const below = numberOf(tags, 0x0005) === 1;
    return `${formatNumber((below ? -1 : 1) * altitude)} m`;
  }
  if (tag === 0x9201 || tag === 0x9202 || tag === 0x9203 || tag === 0x9205) {
    const rational = rationalOf(tags, tag);
    return rational === undefined
      ? undefined
      : `APEX ${formatNumber(rational)}`;
  }
  if (value.rationals) {
    const rational = rationalOf(tags, tag);
    return rational === undefined ? undefined : formatNumber(rational);
  }
  if (value.numbers?.length) {
    const shown = value.numbers
      .slice(0, 4)
      .map((number) => formatNumber(number));
    return shown.join(', ');
  }
  return undefined;
}

function cleanNumber(value: number | undefined) {
  return value !== undefined && Number.isFinite(value) ? value : undefined;
}

export function parseExif(input: ArrayBuffer | Uint8Array): ExifData | null {
  const bytes = isUint8Array(input) ? input : new Uint8Array(input);
  if (bytes.length < 8) return null;
  try {
    let offset: number | null = null;
    if (matchesAt(bytes, 0, String.fromCharCode(0xff, 0xd8, 0xff)))
      offset = jpegExifOffset(bytes);
    else if (matchesAt(bytes, 0, `${String.fromCharCode(0x89)}PNG`))
      offset = pngExifOffset(bytes);
    else if (matchesAt(bytes, 0, 'RIFF')) offset = webpExifOffset(bytes);
    else if (
      matchesAt(bytes, 0, 'II*\u0000') ||
      matchesAt(bytes, 0, 'MM\u0000*')
    )
      offset = 0;
    if (offset === null) return null;
    return parseTiff(bytes, offset);
  } catch {
    return null;
  }
}

export function supportsMetadata(mimeType: string) {
  return ['image/jpeg', 'image/png', 'image/webp', 'image/tiff'].includes(
    mimeType,
  );
}

const METADATA_RANGE_BYTES = 2 * 1024 * 1024;
const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_TEXT_CHUNK = 1024 * 1024;
const MAX_RAW_TEXT = 100000;

export async function parseImageMetadata(
  input: ArrayBuffer | Uint8Array,
): Promise<ImageMetadata> {
  const bytes = isUint8Array(input) ? input : new Uint8Array(input);
  const exif = parseExif(bytes);
  let chunks: PngText[] = [];
  if (matchesAt(bytes, 0, `${String.fromCharCode(0x89)}PNG`)) {
    try {
      chunks = await pngTextChunks(bytes);
    } catch {
      chunks = [];
    }
  }
  return buildImageMetadata(exif, chunks);
}

export async function loadImageMetadata(assetId: string, signal?: AbortSignal) {
  const response = await fetch(
    `/api/v1/assets/${encodeURIComponent(assetId)}/content`,
    {
      headers: { Range: `bytes=0-${METADATA_RANGE_BYTES - 1}` },
      signal,
      cache: 'no-store',
    },
  );
  if (!response.ok && response.status !== 206)
    throw new Error('Metadata fetch failed');
  const buffer = await response.arrayBuffer();
  return parseImageMetadata(buffer);
}

type PngText = { keyword: string; text: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function scalarString(value: unknown, max = 512) {
  if (typeof value !== 'string') return undefined;
  const cleaned = cleanText(
    value.replaceAll('\r\n', ' ').replaceAll('\r', ' ').replaceAll('\n', ' '),
    max,
  );
  return cleaned || undefined;
}

function promptString(value: unknown, max = 8192) {
  if (typeof value !== 'string') return undefined;
  let result = '';
  for (const character of value
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')) {
    const code = character.charCodeAt(0);
    if (code === 0) continue;
    if (code < 0x20 && character !== '\n' && character !== '\t') continue;
    result += character;
    if (result.length >= max) break;
  }
  const trimmed = result.trim();
  return trimmed || undefined;
}

function numberValue(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function decodeText(bytes: Uint8Array) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    let text = '';
    const limit = Math.min(bytes.length, MAX_TEXT_CHUNK);
    for (let index = 0; index < limit; index++)
      text += String.fromCharCode(bytes[index]);
    return text;
  }
}

function truncateRaw(text: string) {
  const value = text.trim();
  return value.length > MAX_RAW_TEXT
    ? `${value.slice(0, MAX_RAW_TEXT)}\n…`
    : value;
}

async function inflateBytes(bytes: Uint8Array) {
  if (typeof DecompressionStream === 'undefined')
    throw new Error('DecompressionStream unavailable');
  const source = new Blob([bytes.slice()]).stream();
  const stream = source.pipeThrough(new DecompressionStream('deflate'));
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.length;
    if (total > MAX_TEXT_BYTES) {
      await reader.cancel();
      throw new Error('PNG text chunk too large');
    }
    parts.push(value);
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

function decodeLatin1(bytes: Uint8Array) {
  let text = '';
  for (let index = 0; index < bytes.length; index++)
    text += String.fromCharCode(bytes[index]);
  return text;
}

async function decodePngTextChunk(
  type: string,
  data: Uint8Array,
): Promise<PngText | null> {
  const zero = data.indexOf(0);
  if (zero <= 0 || zero > 256) return null;
  const keyword = decodeLatin1(data.subarray(0, zero));
  let rest = data.subarray(zero + 1);
  let textBytes: Uint8Array;
  if (type === 'tEXt') {
    textBytes = rest;
  } else if (type === 'zTXt') {
    if (rest.length < 1 || rest[0] !== 0) return null;
    textBytes = await inflateBytes(rest.subarray(1));
  } else {
    if (rest.length < 2 || rest[1] !== 0) return null;
    const compressed = rest[0] === 1;
    rest = rest.subarray(2);
    const languageEnd = rest.indexOf(0);
    if (languageEnd < 0) return null;
    rest = rest.subarray(languageEnd + 1);
    const translatedEnd = rest.indexOf(0);
    if (translatedEnd < 0) return null;
    textBytes = rest.subarray(translatedEnd + 1);
    if (compressed) textBytes = await inflateBytes(textBytes);
  }
  const text = decodeText(textBytes).slice(0, MAX_TEXT_CHUNK);
  return { keyword, text };
}

async function pngTextChunks(bytes: Uint8Array): Promise<PngText[]> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks: PngText[] = [];
  let pos = 8;
  while (pos + 12 <= bytes.length && chunks.length < 128) {
    const length = view.getUint32(pos, false);
    if (length > 0x7fffffff) break;
    const type = String.fromCharCode(
      bytes[pos + 4],
      bytes[pos + 5],
      bytes[pos + 6],
      bytes[pos + 7],
    );
    const dataStart = pos + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) break;
    if (type === 'IEND') break;
    if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
      try {
        const chunk = await decodePngTextChunk(
          type,
          bytes.subarray(dataStart, dataEnd),
        );
        if (chunk) chunks.push(chunk);
      } catch {
        // Ignore malformed or unsupported text chunks and keep the rest.
      }
    }
    pos = dataEnd + 4;
  }
  return chunks;
}

function decodeXmlEntities(text: string) {
  return text.replace(
    /&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos);/g,
    (entity, code: string) => {
      if (code === 'amp') return '&';
      if (code === 'lt') return '<';
      if (code === 'gt') return '>';
      if (code === 'quot') return '"';
      if (code === 'apos') return "'";
      if (code.startsWith('#x') || code.startsWith('#X')) {
        const value = Number.parseInt(code.slice(2), 16);
        return Number.isFinite(value) && value > 0 && value <= 0x10ffff
          ? String.fromCodePoint(value)
          : entity;
      }
      if (code.startsWith('#')) {
        const value = Number.parseInt(code.slice(1), 10);
        return Number.isFinite(value) && value > 0 && value <= 0x10ffff
          ? String.fromCodePoint(value)
          : entity;
      }
      return entity;
    },
  );
}

function xmlTagText(xml: string, name: string) {
  const pattern = new RegExp(
    `<(?:[A-Za-z0-9_.-]+:)?${name}\\b[^>]*>([\\s\\S]*?)<\\/(?:[A-Za-z0-9_.-]+:)?${name}\\s*>`,
    'i',
  );
  const match = xml.match(pattern);
  if (!match) return undefined;
  const value = decodeXmlEntities(
    match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'),
  );
  return cleanText(value, 512) || undefined;
}

function parseVrchatXmp(xml: string): VrcMetadata | null {
  const creatorTool = xmlTagText(xml, 'CreatorTool');
  const authorId = xmlTagText(xml, 'AuthorID');
  const authorName = xmlTagText(xml, 'Author');
  const worldId = xmlTagText(xml, 'WorldID');
  const worldName = xmlTagText(xml, 'WorldDisplayName');
  const instanceId =
    xmlTagText(xml, 'InstanceID') ?? xmlTagText(xml, 'InstanceId');
  const createdAt = xmlTagText(xml, 'CreateDate');
  if (
    !authorId &&
    !authorName &&
    !worldId &&
    !worldName &&
    !instanceId &&
    !createdAt &&
    creatorTool?.toLowerCase() !== 'vrchat'
  )
    return null;
  const isVrchat =
    /ns\.vrchat\.com\/vrc\//i.test(xml) ||
    creatorTool?.toLowerCase() === 'vrchat' ||
    Boolean(authorId || worldId || worldName || instanceId);
  if (!isVrchat) return null;
  return {
    source: 'vrchat',
    authorId,
    authorName,
    worldId,
    worldName,
    instanceId,
    createdAt,
    creatorTool,
    players: [],
  };
}

function parseVrcxJson(text: string): VrcMetadata | null {
  if (text.length > MAX_TEXT_BYTES) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  if (scalarString(value.application, 64)?.toLowerCase() !== 'vrcx')
    return null;
  const author = isRecord(value.author) ? value.author : undefined;
  const world = isRecord(value.world) ? value.world : undefined;
  const playersRaw = Array.isArray(value.players) ? value.players : [];
  const players: VrcPlayer[] = [];
  for (const player of playersRaw.slice(0, 256)) {
    if (!isRecord(player)) continue;
    const id = scalarString(player.id, 128);
    const displayName = scalarString(player.displayName, 128);
    if (id || displayName) players.push({ id, displayName });
  }
  const parsed: VrcMetadata = {
    source: 'vrcx',
    authorId: scalarString(author?.id, 128),
    authorName: scalarString(author?.displayName, 128),
    worldId: scalarString(world?.id, 128),
    worldName: scalarString(world?.name, 256),
    instanceId: scalarString(world?.instanceId, 512),
    players,
  };
  if (
    !parsed.authorId &&
    !parsed.authorName &&
    !parsed.worldId &&
    !parsed.worldName &&
    !parsed.instanceId &&
    players.length === 0
  )
    return null;
  return parsed;
}

function mergeVrc(
  primary: VrcMetadata | null,
  secondary: VrcMetadata | null,
): VrcMetadata | null {
  if (!primary) return secondary;
  if (!secondary) return primary;
  return {
    source: 'both',
    authorId: primary.authorId ?? secondary.authorId,
    authorName: primary.authorName ?? secondary.authorName,
    worldId: primary.worldId ?? secondary.worldId,
    worldName: primary.worldName ?? secondary.worldName,
    instanceId: primary.instanceId ?? secondary.instanceId,
    createdAt: primary.createdAt ?? secondary.createdAt,
    creatorTool: primary.creatorTool ?? secondary.creatorTool,
    players: primary.players.length > 0 ? primary.players : secondary.players,
  };
}

export type VrcInstanceInfo = {
  access: string;
  region?: string;
  ageGate: boolean;
  canRequestInvite: boolean;
  groupAccess?: string;
};

export function describeVrcInstance(
  instanceId?: string,
): VrcInstanceInfo | null {
  if (!instanceId) return null;
  const flags = instanceId.split('~').slice(1);
  let access = 'パブリック';
  if (flags.some((flag) => flag.startsWith('private(')))
    access = 'プライベート';
  else if (flags.some((flag) => flag.startsWith('friends(')))
    access = 'フレンド限定';
  else if (flags.some((flag) => flag.startsWith('hidden(')))
    access = 'フレンド+';
  else if (flags.some((flag) => flag.startsWith('group('))) access = 'グループ';
  let region: string | undefined;
  const regionFlag = flags.find((flag) => flag.startsWith('region('));
  if (regionFlag) {
    const code = regionFlag.slice(7, -1).toUpperCase();
    const regions: Record<string, string> = {
      JP: '日本',
      US: 'アメリカ',
      EU: 'ヨーロッパ',
    };
    region = regions[code] ?? code;
  }
  let groupAccess: string | undefined;
  const groupFlag = flags.find((flag) => flag.startsWith('groupAccessType('));
  if (groupFlag) {
    const type = groupFlag.slice(16, -1).toLowerCase();
    groupAccess =
      type === 'public'
        ? 'グループ公開'
        : type === 'plus'
          ? 'グループプラス'
          : type === 'members'
            ? 'グループメンバー限定'
            : type;
  }
  return {
    access,
    region,
    groupAccess,
    ageGate: flags.includes('ageGate'),
    canRequestInvite: flags.includes('canRequestInvite'),
  };
}

function jsonText(text?: string) {
  if (!text) return undefined;
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return undefined;
  if (trimmed.length > 1024 * 1024) return undefined;
  return trimmed;
}

function parseJson(text?: string): unknown {
  const json = jsonText(text);
  if (!json) return undefined;
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}

function isComfyPrompt(value: unknown): value is Record<string, unknown> {
  return (
    isRecord(value) &&
    Object.values(value).some(
      (node) => isRecord(node) && typeof node.class_type === 'string',
    )
  );
}

function isComfyWorkflow(value: unknown): value is { nodes: unknown[] } {
  return isRecord(value) && Array.isArray(value.nodes);
}

function comfyNodeSummary(
  value: unknown,
): { total: number; types: string[] } | undefined {
  if (isComfyPrompt(value)) {
    const nodes = Object.values(value).filter(
      (node): node is Record<string, unknown> =>
        isRecord(node) && typeof node.class_type === 'string',
    );
    return {
      total: nodes.length,
      types: [...new Set(nodes.map((node) => String(node.class_type)))],
    };
  }
  if (isComfyWorkflow(value)) {
    const nodes = value.nodes.filter(
      (node): node is Record<string, unknown> =>
        isRecord(node) && typeof node.type === 'string',
    );
    return {
      total: nodes.length,
      types: [...new Set(nodes.map((node) => String(node.type)))],
    };
  }
  return undefined;
}

function parseComfyMetadata(
  promptText?: string,
  workflowText?: string,
): GenerationMetadata | null {
  const promptJson = parseJson(promptText);
  const workflowJson = parseJson(workflowText);
  const prompt = isComfyPrompt(promptJson) ? promptJson : undefined;
  const workflow = isComfyWorkflow(workflowJson) ? workflowJson : undefined;
  if (!prompt && !workflow) return null;
  const raw: { label: string; text: string }[] = [];
  if (prompt && promptText)
    raw.push({ label: 'prompt', text: truncateRaw(promptText) });
  if (workflow && workflowText)
    raw.push({ label: 'workflow', text: truncateRaw(workflowText) });
  const summary = comfyNodeSummary(prompt ?? workflow);
  if (!prompt) {
    return {
      source: 'comfyui',
      label: 'ComfyUI',
      models: [],
      nodes: summary,
      extras: [],
      raw,
    };
  }
  const nodeMap = new Map<
    string,
    { classType: string; inputs: Record<string, unknown> }
  >();
  for (const [id, value] of Object.entries(prompt)) {
    if (!isRecord(value) || typeof value.class_type !== 'string') continue;
    nodeMap.set(id, {
      classType: value.class_type,
      inputs: isRecord(value.inputs) ? value.inputs : {},
    });
  }
  const nodes = [...nodeMap.values()];
  const sampler =
    nodes.find((node) => /KSampler/i.test(node.classType)) ??
    nodes.find(
      (node) =>
        numberValue(node.inputs.steps) !== undefined &&
        (numberValue(node.inputs.cfg) !== undefined ||
          typeof node.inputs.sampler_name === 'string'),
    );
  const inputs = sampler?.inputs ?? {};
  const steps = numberValue(inputs.steps);
  const cfg = numberValue(inputs.cfg) ?? numberValue(inputs.cfg_scale);
  const denoise = numberValue(inputs.denoise);
  const samplerName =
    scalarString(inputs.sampler_name) ?? scalarString(inputs.sampler);
  const scheduler = scalarString(inputs.scheduler);
  const seedMatch = (promptText ?? '').match(
    /"(?:seed|noise_seed)"\s*:\s*(\d+)/,
  );
  const seedValue = inputs.seed ?? inputs.noise_seed;
  const seed = seedMatch
    ? seedMatch[1]
    : typeof seedValue === 'number' && Number.isFinite(seedValue)
      ? String(seedValue)
      : scalarString(seedValue, 64);

  const resolveText = (
    link: unknown,
    visited: Set<string>,
  ): string | undefined => {
    if (!Array.isArray(link) || link.length < 2) return undefined;
    if (Array.isArray(link[0])) {
      for (const entry of link) {
        const found = resolveText(entry, visited);
        if (found) return found;
      }
      return undefined;
    }
    const id = String(link[0]);
    if (visited.has(id)) return undefined;
    const node = nodeMap.get(id);
    if (!node) return undefined;
    const next = new Set(visited);
    next.add(id);
    if (
      typeof node.inputs.text === 'string' &&
      /TextEncode|Prompt|Text/i.test(node.classType)
    )
      return promptString(node.inputs.text);
    for (const key of [
      'conditioning',
      'conditioning_to',
      'conditioning_1',
      'positive',
      'negative',
      'text',
      'clip',
    ]) {
      if (key in node.inputs) {
        const found = resolveText(node.inputs[key], next);
        if (found) return found;
      }
    }
    for (const entry of Object.values(node.inputs)) {
      if (Array.isArray(entry)) {
        const found = resolveText(entry, next);
        if (found) return found;
      }
    }
    return undefined;
  };

  let positive = sampler ? resolveText(inputs.positive, new Set()) : undefined;
  let negative = sampler ? resolveText(inputs.negative, new Set()) : undefined;
  const textNodes = nodes
    .filter(
      (node) =>
        typeof node.inputs.text === 'string' &&
        /CLIPTextEncode|TextEncode/i.test(node.classType),
    )
    .map((node) => promptString(node.inputs.text))
    .filter((text): text is string => Boolean(text));
  if (!positive && textNodes.length > 0)
    positive = textNodes.find((text) => text !== negative) ?? textNodes[0];
  if (!negative && textNodes.length > 1)
    negative = textNodes.find((text) => text !== positive);

  const dimensionNodes = [...nodes].sort(
    (left, right) =>
      Number(/Latent/i.test(right.classType)) -
      Number(/Latent/i.test(left.classType)),
  );
  let width: number | undefined;
  let height: number | undefined;
  for (const node of dimensionNodes) {
    const w = numberValue(node.inputs.width);
    const h = numberValue(node.inputs.height);
    if (w && h && w > 0 && h > 0) {
      width = w;
      height = h;
      break;
    }
  }

  const models: string[] = [];
  const modelKeys = [
    'ckpt_name',
    'unet_name',
    'model_name',
    'lora_name',
    'vae_name',
    'clip_name',
    'control_net_name',
    'ipadapter_file',
    'upscale_model',
    'gligen_name',
  ];
  for (const node of nodes) {
    for (const key of modelKeys) {
      const value = scalarString(node.inputs[key], 200);
      if (value && !models.includes(value)) models.push(value);
    }
  }
  const model =
    nodes
      .map(
        (node) =>
          scalarString(node.inputs.ckpt_name, 200) ??
          scalarString(node.inputs.unet_name, 200) ??
          scalarString(node.inputs.model_name, 200),
      )
      .find(Boolean) ?? models[0];
  const extras: { label: string; value: string }[] = [];
  for (const key of [
    'start_at_step',
    'end_at_step',
    'add_noise',
    'return_with_leftover_noise',
  ]) {
    const value = inputs[key];
    if (
      typeof value === 'number' ||
      typeof value === 'string' ||
      typeof value === 'boolean'
    )
      extras.push({ label: key, value: String(value) });
  }
  return {
    source: 'comfyui',
    label: 'ComfyUI',
    prompt: positive,
    negativePrompt: negative,
    model,
    models,
    sampler: samplerName,
    scheduler,
    steps,
    cfg,
    seed,
    width,
    height,
    denoise,
    nodes: summary,
    extras,
    raw,
  };
}

function parseAutomatic1111(text: string): GenerationMetadata | null {
  if (text.length > MAX_TEXT_BYTES) return null;
  const normalized = text
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
    .trim();
  if (!/Steps:\s*\d+/i.test(normalized) || !/Sampler:/i.test(normalized))
    return null;
  const lines = normalized.split('\n');
  let paramsIndex = -1;
  for (let index = lines.length - 1; index >= 0; index--) {
    if (/Steps:\s*\d+/i.test(lines[index]) && /Sampler:/i.test(lines[index])) {
      paramsIndex = index;
      break;
    }
  }
  if (paramsIndex < 0) return null;
  let negativeStart = -1;
  for (let index = 0; index < paramsIndex; index++) {
    if (/^Negative prompt:/i.test(lines[index])) negativeStart = index;
  }
  const positiveLines = lines.slice(
    0,
    negativeStart >= 0 ? negativeStart : paramsIndex,
  );
  const negativeLines =
    negativeStart >= 0
      ? [
          lines[negativeStart].replace(/^Negative prompt:\s*/i, ''),
          ...lines.slice(negativeStart + 1, paramsIndex),
        ]
      : [];
  const paramsText = lines[paramsIndex];
  const params = new Map<string, string>();
  const pattern =
    /([A-Za-z][A-Za-z0-9 _-]*?):\s*([^,]*?)(?=\s*,\s*[A-Za-z][A-Za-z0-9 _-]*?:|$)/g;
  for (const match of paramsText.matchAll(pattern)) {
    const key = match[1].trim();
    const value = match[2].trim();
    if (key && value) params.set(key, value);
  }
  if (params.size === 0) return null;
  const get = (...keys: string[]) => {
    for (const key of keys) {
      const value = params.get(key);
      if (value) return value;
    }
    return undefined;
  };
  const size = get('Size');
  let width: number | undefined;
  let height: number | undefined;
  if (size) {
    const match = size.match(/^(\d+)\s*[x×]\s*(\d+)$/i);
    if (match) {
      width = Number(match[1]);
      height = Number(match[2]);
    }
  }
  const mapped = new Set([
    'Steps',
    'Sampler',
    'Schedule type',
    'Scheduler',
    'CFG scale',
    'Seed',
    'Size',
    'Model',
    'Model hash',
    'Denoising strength',
  ]);
  const extras: { label: string; value: string }[] = [];
  for (const [key, value] of params) {
    if (mapped.has(key)) continue;
    extras.push({ label: key, value: value.slice(0, 160) });
  }
  const model = get('Model') ?? get('Model hash');
  const steps = numberValue(get('Steps'));
  const cfg = numberValue(get('CFG scale'));
  const denoise = numberValue(get('Denoising strength'));
  const seed = get('Seed');
  const sampler = get('Sampler');
  const scheduler = get('Schedule type', 'Scheduler');
  return {
    source: 'automatic1111',
    label: 'Stable Diffusion WebUI',
    prompt: promptString(positiveLines.join('\n')),
    negativePrompt: promptString(negativeLines.join('\n')),
    model,
    models: model ? [model] : [],
    sampler,
    scheduler,
    steps,
    cfg,
    seed,
    width,
    height,
    denoise,
    extras: extras.slice(0, 12),
    raw: [{ label: 'parameters', text: truncateRaw(normalized) }],
  };
}

function parseGenericGeneration(
  value: unknown,
  key: string,
): GenerationMetadata | null {
  if (!isRecord(value)) return null;
  let params: Record<string, unknown> = value;
  if (isRecord(value.sui_image_params))
    params = { ...value, ...value.sui_image_params };
  const positive =
    promptString(params.positive_prompt) ?? promptString(params.prompt);
  const negative =
    promptString(params.negative_prompt) ?? promptString(params.negative);
  const steps = numberValue(params.steps);
  const cfg = numberValue(params.cfg_scale) ?? numberValue(params.cfg);
  const sampler =
    scalarString(params.sampler_name) ?? scalarString(params.sampler);
  const scheduler = scalarString(params.scheduler);
  const rawSeed = params.seed;
  const seed =
    typeof rawSeed === 'number' && Number.isFinite(rawSeed)
      ? String(rawSeed)
      : scalarString(rawSeed, 64);
  let width = numberValue(params.width);
  let height = numberValue(params.height);
  const size = scalarString(params.size);
  if (size) {
    const match = size.match(/^(\d+)\s*[x×]\s*(\d+)$/i);
    if (match) {
      width = width ?? Number(match[1]);
      height = height ?? Number(match[2]);
    }
  }
  const models: string[] = [];
  const addModel = (entry: unknown) => {
    if (typeof entry === 'string') {
      const name = scalarString(entry, 200);
      if (name) models.push(name);
    } else if (isRecord(entry)) {
      const name =
        scalarString(entry.name, 200) ??
        scalarString(entry.key, 200) ??
        scalarString(entry.model_name, 200);
      if (name) models.push(name);
    }
  };
  const rawModel = params.model;
  if (isRecord(rawModel)) {
    addModel(rawModel);
    if (isRecord(rawModel.model)) addModel(rawModel.model);
  } else addModel(rawModel);
  if (Array.isArray(params.models))
    for (const entry of params.models) addModel(entry);
  if (Array.isArray(params.loras))
    for (const entry of params.loras) addModel(entry);
  const model = models[0];
  const mapped = new Set([
    'sui_image_params',
    'positive_prompt',
    'prompt',
    'negative_prompt',
    'negative',
    'steps',
    'cfg_scale',
    'cfg',
    'sampler_name',
    'sampler',
    'scheduler',
    'seed',
    'width',
    'height',
    'size',
    'model',
    'models',
    'loras',
    'denoising_strength',
    'denoise',
  ]);
  const extras: { label: string; value: string }[] = [];
  for (const [name, entry] of Object.entries(params)) {
    if (mapped.has(name) || isRecord(entry) || Array.isArray(entry)) continue;
    if (
      typeof entry === 'string' ||
      typeof entry === 'number' ||
      typeof entry === 'boolean'
    ) {
      const text = scalarString(String(entry), 160);
      if (text) extras.push({ label: name, value: text });
    }
  }
  if (
    !positive &&
    !negative &&
    steps === undefined &&
    cfg === undefined &&
    seed === undefined &&
    !model &&
    !sampler
  )
    return null;
  const lowerKey = key.toLowerCase();
  const isInvoke = lowerKey.includes('invokeai');
  const isFooocus =
    lowerKey.includes('fooocus') ||
    isRecord(value.fooocus_scheme) ||
    typeof value.fooocus_scheme === 'string';
  return {
    source: isInvoke ? 'invokeai' : 'generic',
    label: isInvoke ? 'InvokeAI' : isFooocus ? 'Fooocus' : '生成メタデータ',
    prompt: positive,
    negativePrompt: negative,
    model,
    models,
    sampler,
    scheduler,
    steps,
    cfg,
    seed,
    width,
    height,
    denoise:
      numberValue(params.denoising_strength) ?? numberValue(params.denoise),
    extras: extras.slice(0, 12),
    raw: [
      { label: key, text: truncateRaw(JSON.stringify(value, null, 2) ?? '') },
    ],
  };
}

function buildImageMetadata(
  exifInput: ExifData | null,
  chunks: PngText[],
): ImageMetadata {
  let exif = exifInput;
  const consumed = new Set<string>();
  let vrcx: VrcMetadata | null = null;
  let vrchat: VrcMetadata | null = null;
  for (const chunk of chunks) {
    const text = chunk.text;
    if (!text.trim()) continue;
    if (
      chunk.keyword.toLowerCase() === 'xml:com.adobe.xmp' ||
      text.includes('<x:xmpmeta')
    ) {
      const parsed = parseVrchatXmp(text);
      if (parsed) {
        vrchat = mergeVrc(vrchat, parsed);
        consumed.add(chunk.keyword);
      }
    } else if (chunk.keyword === 'Description') {
      const parsed = parseVrcxJson(text);
      if (parsed) {
        vrcx = mergeVrc(vrcx, parsed);
        consumed.add(chunk.keyword);
      }
    }
  }
  const vrc = mergeVrc(vrcx, vrchat);

  const chunkMap = new Map<string, string>();
  for (const chunk of chunks) {
    if (chunk.text.trim() && !chunkMap.has(chunk.keyword))
      chunkMap.set(chunk.keyword, chunk.text);
  }
  let generation: GenerationMetadata | null = null;
  const promptText = chunkMap.get('prompt');
  const workflowText = chunkMap.get('workflow');
  if (promptText || workflowText) {
    generation = parseComfyMetadata(promptText, workflowText);
    if (generation) {
      if (promptText) consumed.add('prompt');
      if (workflowText) consumed.add('workflow');
    }
  }
  if (!generation) {
    const parametersKey = chunkMap.has('parameters')
      ? 'parameters'
      : chunkMap.has('Comment')
        ? 'Comment'
        : undefined;
    const parametersText = parametersKey
      ? chunkMap.get(parametersKey)
      : undefined;
    if (parametersText && parametersKey) {
      const parsed = parseJson(parametersText);
      generation =
        parsed !== undefined
          ? parseGenericGeneration(parsed, parametersKey)
          : parseAutomatic1111(parametersText);
      if (generation) consumed.add(parametersKey);
    }
  }
  if (!generation) {
    const invokeText = chunkMap.get('invokeai_metadata');
    if (invokeText) {
      const parsed = parseJson(invokeText);
      if (parsed !== undefined)
        generation = parseGenericGeneration(parsed, 'invokeai_metadata');
      if (generation) consumed.add('invokeai_metadata');
    }
  }
  if (!generation) {
    const invokeWorkflow = chunkMap.get('invokeai_workflow');
    if (invokeWorkflow) {
      const parsed = parseJson(invokeWorkflow);
      if (parsed !== undefined)
        generation = parseGenericGeneration(parsed, 'invokeai_workflow');
      if (generation) consumed.add('invokeai_workflow');
    }
  }
  if (generation && chunkMap.has('invokeai_workflow')) {
    if (!generation.raw.some((item) => item.label === 'invokeai_workflow')) {
      const workflow = chunkMap.get('invokeai_workflow');
      if (workflow)
        generation.raw.push({
          label: 'invokeai_workflow',
          text: truncateRaw(workflow),
        });
    }
    consumed.add('invokeai_workflow');
  }
  if (!generation && exif?.userComment) {
    const parsed = parseJson(exif.userComment);
    generation =
      parsed !== undefined
        ? parseGenericGeneration(parsed, 'UserComment')
        : parseAutomatic1111(exif.userComment);
    if (generation)
      exif = {
        ...exif,
        userComment: undefined,
        records: exif.records.filter(
          (record) => record.label !== 'ユーザーコメント',
        ),
      };
  }
  if (exif) {
    const makeJson =
      exif.make && jsonText(exif.make) ? parseJson(exif.make) : undefined;
    const modelJson =
      exif.model && jsonText(exif.model) ? parseJson(exif.model) : undefined;
    if (makeJson !== undefined || modelJson !== undefined) {
      let comfyPrompt: string | undefined;
      let comfyWorkflow: string | undefined;
      const consider = (value: unknown, raw: string | undefined) => {
        if (isComfyPrompt(value)) comfyPrompt = comfyPrompt ?? raw;
        else if (isComfyWorkflow(value)) comfyWorkflow = comfyWorkflow ?? raw;
      };
      if (exif.make) consider(makeJson, exif.make);
      if (exif.model) consider(modelJson, exif.model);
      if (comfyPrompt || comfyWorkflow) {
        const parsed = parseComfyMetadata(comfyPrompt, comfyWorkflow);
        if (parsed) generation = generation ?? parsed;
      }
      exif = {
        ...exif,
        make: exif.make && jsonText(exif.make) ? undefined : exif.make,
        model: exif.model && jsonText(exif.model) ? undefined : exif.model,
        records: exif.records.filter(
          (record) =>
            !(
              (record.label === 'メーカー' || record.label === 'モデル') &&
              jsonText(record.value)
            ),
        ),
      };
    }
  }
  const text: MetadataText[] = [];
  for (const chunk of chunks) {
    if (consumed.has(chunk.keyword)) continue;
    const value = chunk.text.trim();
    if (!value) continue;
    if (text.some((item) => item.keyword === chunk.keyword)) continue;
    text.push({ keyword: chunk.keyword, text: value.slice(0, 2000) });
    if (text.length >= 24) break;
  }
  return { exif, vrc, generation, text };
}

export function formatNumber(value: number) {
  if (!Number.isFinite(value)) return '—';
  if (Number.isInteger(value)) return String(value);
  const rounded = Number(value.toFixed(2));
  return String(rounded);
}

export function formatAperture(fNumber?: number) {
  const value = cleanNumber(fNumber);
  if (value === undefined || value <= 0) return '—';
  return `f/${formatNumber(Number(value.toFixed(1)))}`;
}

export function formatShutter(seconds?: number) {
  const value = cleanNumber(seconds);
  if (value === undefined || value <= 0) return '—';
  if (value >= 0.5) return `${formatNumber(Number(value.toFixed(1)))} s`;
  return `1/${Math.round(1 / value)} s`;
}

export function formatFocal(millimeters?: number) {
  const value = cleanNumber(millimeters);
  if (value === undefined || value <= 0) return '—';
  return `${formatNumber(Number(value.toFixed(1)))} mm`;
}

export function formatIso(iso?: number) {
  const value = cleanNumber(iso);
  if (value === undefined || value <= 0) return '—';
  return `ISO ${Math.round(value)}`;
}

export function formatExposureBias(ev?: number) {
  const value = cleanNumber(ev);
  if (value === undefined) return '—';
  const rounded = Number(value.toFixed(1));
  if (rounded === 0) return '0 EV';
  return `${rounded > 0 ? '+' : ''}${formatNumber(rounded)} EV`;
}

export function formatExifDate(raw?: string) {
  if (!raw) return null;
  const match = raw.match(
    /^(\d{4})[:\-/](\d{2})[:\-/](\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/,
  );
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const weekday = '日月火水木金土'[
    new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  ];
  return {
    date: `${year}年${month}月${day}日`,
    time: `${match[4]}:${match[5]}${match[6] ? `:${match[6]}` : ''}`,
    weekday: `(${weekday})`,
  };
}

export function formatCoordinates(latitude: number, longitude: number) {
  const lat = `${Math.abs(latitude).toFixed(5)}° ${latitude >= 0 ? 'N' : 'S'}`;
  const lon = `${Math.abs(longitude).toFixed(5)}° ${longitude >= 0 ? 'E' : 'W'}`;
  return `${lat}, ${lon}`;
}

export function formatAltitude(meters?: number) {
  const value = cleanNumber(meters);
  if (value === undefined) return '—';
  return `${formatNumber(Number(value.toFixed(0)))} m`;
}

function formatDms(pairs: [number, number][]) {
  const parts: number[] = [];
  for (let index = 0; index < Math.min(3, pairs.length); index++) {
    const [numerator, denominator] = pairs[index];
    if (denominator === 0) return undefined;
    parts.push(numerator / denominator);
  }
  if (parts.length === 0) return undefined;
  const [degrees, minutes = 0, seconds = 0] = parts;
  const secondText = seconds
    ? `${formatNumber(Number(seconds.toFixed(1)))}"`
    : '';
  return `${formatNumber(degrees)}° ${formatNumber(Number(minutes.toFixed(1)))}' ${secondText}`.trim();
}

export function fieldOfViewDegrees(focalLength35?: number) {
  const value = cleanNumber(focalLength35);
  if (value === undefined || value <= 0) return undefined;
  const degrees = (2 * Math.atan(36 / (2 * value)) * 180) / Math.PI;
  return Math.min(140, Math.max(1, degrees));
}

export function orientationLabel(value?: number) {
  switch (value) {
    case 1:
      return '正位置';
    case 2:
      return '左右反転';
    case 3:
      return '180°回転';
    case 4:
      return '上下反転';
    case 5:
      return '反転して270°回転';
    case 6:
      return '反転して90°回転';
    case 7:
      return '反転して180°回転';
    case 8:
      return '反転して270°回転';
    default:
      return value === undefined ? undefined : `不明 (${value})`;
  }
}

export function exposureProgramLabel(value?: number) {
  const labels: Record<number, string> = {
    0: '未設定',
    1: 'マニュアル',
    2: 'プログラムAE',
    3: '絞り優先AE',
    4: 'シャッター優先AE',
    5: 'クリエイティブ',
    6: 'アクションプログラム',
    7: 'ポートレート',
    8: 'ランドスケープ',
    9: '夜想',
  };
  return value === undefined
    ? undefined
    : (labels[value] ?? `その他 (${value})`);
}

export function meteringModeLabel(value?: number) {
  const labels: Record<number, string> = {
    0: '不明',
    1: '平均',
    2: '中央部重点',
    3: 'スポット',
    4: 'マルチスポット',
    5: '分割',
    6: '部分',
    255: 'その他',
  };
  return value === undefined
    ? undefined
    : (labels[value] ?? `その他 (${value})`);
}

export function flashLabel(value?: number) {
  if (value === undefined) return undefined;
  if (!(value & 0x1)) {
    const mode = (value >> 3) & 0x3;
    return mode === 2 || mode === 3 ? '非発光' : '発光なし';
  }
  if (value & 0x40) return '発光（赤目軽減）';
  const mode = (value >> 3) & 0x3;
  if (mode === 1) return '強制発光';
  if (mode === 2) return '発光（自動）';
  if (mode === 3) return '自動発光';
  return '発光';
}

export function whiteBalanceLabel(value?: number) {
  if (value === undefined) return undefined;
  if (value === 0) return '自動';
  if (value === 1) return 'マニュアル';
  return `その他 (${value})`;
}

export function exposureModeLabel(value?: number) {
  const labels: Record<number, string> = {
    0: '自動露出',
    1: 'マニュアル露出',
    2: '自動ブラケット',
  };
  return value === undefined
    ? undefined
    : (labels[value] ?? `その他 (${value})`);
}

export function colorSpaceLabel(value?: number) {
  if (value === undefined) return undefined;
  if (value === 1) return 'sRGB';
  if (value === 2) return 'Adobe RGB';
  if (value === 0xffff) return '未校正';
  return `その他 (${value})`;
}

export function resolutionUnitLabel(value?: number) {
  if (value === undefined) return undefined;
  if (value === 2) return 'インチ';
  if (value === 3) return 'センチメートル';
  return `その他 (${value})`;
}
