export const ratings = [
  'general',
  'sensitive',
  'questionable',
  'explicit',
  'unrated',
] as const;
export type Rating = (typeof ratings)[number];
export const ratingLabel = (rating: Rating) =>
  rating === 'unrated' ? '未判定' : rating;
export const characterPresences = [true, false] as const;
export const characterPresenceLabel = (hasCharacter: boolean) =>
  hasCharacter ? 'あり' : 'なし';

export type Asset = {
  aliases?: string[];
  series_kind?: 'collection' | 'composite';
  series_version?: number;
  member_ids?: string[];
  composite_id?: string;
  cover_asset_id?: string;
  blob_asset_ids?: string[];
  matched_asset_id?: string;
  is_favorite?: boolean;
  asset_id: string;
  filename: string;
  mime_type: string;
  tags: string[];
  characters?: string[];
  rating?: Rating;
  status: string;
  snippet?: string;
  page_number?: number;
  start_ms?: number;
  end_ms?: number;
};
export type AssetHit = Pick<
  Asset,
  'matched_asset_id' | 'page_number' | 'start_ms' | 'end_ms'
>;

export type AssetChanges = {
  filename?: string;
  tags?: string[];
  characters?: string[];
  rating?: Rating;
};

export type Rendition = {
  rendition_id: string;
  profile_id: string;
  mime_type: string;
};
export type Job = {
  job_id: string;
  job_type: string;
  status: string;
  attempts: number;
  error_code?: string;
};
export type Me = { principal_id: string; csrf_token: string };
export type Mode =
  | 'keyword'
  | 'semantic'
  | 'hybrid'
  | 'perceptual'
  | 'exact_duplicate'
  | 'recommendation';
export type AssetSort =
  'created_desc' | 'created_asc' | 'updated_desc' | 'updated_asc';
export type LibrarySort = AssetSort | 'favorite_desc';
export const assetSorts: { id: AssetSort; label: string }[] = [
  { id: 'created_desc', label: '追加が新しい順' },
  { id: 'created_asc', label: '追加が古い順' },
  { id: 'updated_desc', label: '更新が新しい順' },
  { id: 'updated_asc', label: '更新が古い順' },
];
export type SearchContext = {
  groupIds?: string[];
  personalized?: boolean;
  sessionId?: string;
  recommendationStatus?: 'ready' | 'insufficient_information';
  favorites?: boolean;
  mode: Mode;
  query: string;
  tag?: string;
  character?: string;
  source?: Asset;
  ratings?: Rating[];
  hasCharacter?: boolean[];
  sort?: AssetSort;
};
export type View = 'list' | 'grid' | 'detailed-grid';
export type Kind = 'all' | 'image' | 'video' | 'audio' | 'document' | 'series';
export const statuses: Record<string, string> = {
  pending: 'アップロード待ち',
  uploading: 'アップロード中',
  stored: '解析待ち',
  processing: '解析中',
  ready: '完了',
  failed: '失敗',
  queued: '待機中',
  retry: '再試行待ち',
  running: '実行中',
  completed: '完了',
};
export const kinds: { id: Kind; label: string }[] = [
  { id: 'all', label: 'すべて' },
  { id: 'series', label: 'シリーズ' },
  { id: 'image', label: '画像' },
  { id: 'video', label: '動画' },
  { id: 'audio', label: '音声' },
  { id: 'document', label: 'PDF・その他' },
];
export const pageSize = 200;
export const allFiles: SearchContext = { mode: 'keyword', query: '' };

export function matchesCharacterPresence(asset: Asset, selected?: boolean[]) {
  if (!selected) return true;
  return selected.includes((asset.characters?.length ?? 0) > 0);
}

export function kindOf(asset: Asset): Kind {
  if (asset.series_kind) return 'series';
  const type = asset.mime_type.split('/')[0];
  return type === 'image' || type === 'video' || type === 'audio'
    ? type
    : 'document';
}

export function locationOf(asset: Asset) {
  if (asset.page_number !== undefined) return `${asset.page_number} ページ`;
  if (asset.start_ms !== undefined)
    return `${Math.floor(asset.start_ms / 60000)}:${String(Math.floor(asset.start_ms / 1000) % 60).padStart(2, '0')}`;
  return '';
}

export function renditionName(profile: string) {
  if (profile === 'thumbnail-v1') return 'サムネイル';
  if (profile === 'character.icon-v1') return '代表画像 · WebP';
  if (profile === 'image.webp-v1') return '画像 · WebP';
  if (profile === 'video.mp4-v1') return '動画 · MP4';
  if (profile === 'audio.opus-v1') return '音声 · Opus';
  const page = profile.match(/^pdf\.page-(\d+)-v1$/);
  return page ? `${page[1]} ページ · PNG` : profile;
}

export type HashStatus = 'pending' | 'ready' | 'unsupported';
export type Recommendation = Asset & {
  score: number;
  common_tags: string[];
  common_characters: string[];
  perceptual?: 'visual' | 'audio';
};
