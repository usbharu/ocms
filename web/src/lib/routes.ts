import {
  type AssetHit,
  type AssetSort,
  assetSorts,
  characterPresences,
  type Kind,
  kinds,
  type Mode,
  type Rating,
  ratings,
  type SearchContext,
} from './assets';

export type Section =
  | 'groups'
  | 'series'
  | 'library'
  | 'tags'
  | 'characters'
  | 'favorites'
  | 'recommendations';
export type RouteState = {
  section: Section;
  context: SearchContext;
  sourceId?: string;
  assetId?: string;
  hit: AssetHit;
  viewer: boolean;
  page: number;
  kind: Kind;
  tagView: 'list' | 'cloud' | 'graph';
  known: boolean;
};

export function parseRoute(pathname: string, search: string): RouteState {
  const params = new URLSearchParams(search);
  const detail = /^\/assets\/([^/]+)(\/view)?$/.exec(pathname);
  const sections = [
    'library',
    'groups',
    'series',
    'tags',
    'characters',
    'favorites',
    'recommendations',
  ];
  const series = /^\/series(?:\/(?:new|[^/]+)(?:\/(?:edit|view))?)?$/.test(
    pathname,
  );
  const group = /^\/groups\/([^/]+)$/.exec(pathname);
  const candidate = group
    ? 'groups'
    : series
      ? 'series'
      : detail
        ? params.get('from')
        : pathname.slice(1);
  const section = (
    candidate &&
    sections.includes(candidate) &&
    (!detail || !['tags', 'characters'].includes(candidate))
      ? candidate
      : 'library'
  ) as Section;
  const modes: Mode[] = [
    'keyword',
    'semantic',
    'hybrid',
    'perceptual',
    'exact_duplicate',
    'recommendation',
  ];
  const sourceId = params.get('source') || undefined;
  const rawMode = params.get('mode') as Mode;
  const mode =
    modes.includes(rawMode) &&
    (sourceId
      ? ['perceptual', 'exact_duplicate', 'recommendation'].includes(rawMode)
      : ['keyword', 'semantic', 'hybrid'].includes(rawMode))
      ? rawMode
      : sourceId
        ? 'recommendation'
        : 'keyword';
  const tag = params.get('tag') || undefined;
  const character = tag ? undefined : params.get('character') || undefined;
  const rawRatings = params.get('ratings');
  const selectedRatings =
    rawRatings === null
      ? undefined
      : rawRatings === 'none'
        ? []
        : ratings.some((rating) => rawRatings.split(',').includes(rating))
          ? ratings.filter((rating) => rawRatings.split(',').includes(rating))
          : undefined;
  const rawHasCharacter = params.get('has_character');
  const hasCharacterValues: string[] =
    rawHasCharacter === null ? [] : rawHasCharacter.split(',');
  const parsedHasCharacter =
    rawHasCharacter === null
      ? undefined
      : rawHasCharacter === 'none'
        ? []
        : hasCharacterValues.length > 0 &&
            hasCharacterValues.every(
              (value) => value === 'true' || value === 'false',
            )
          ? characterPresences.filter((value) =>
              hasCharacterValues.includes(value ? 'true' : 'false'),
            )
          : undefined;
  const hasCharacter =
    parsedHasCharacter?.length === characterPresences.length
      ? undefined
      : parsedHasCharacter;
  const rawSort = params.get('sort');
  const sort = assetSorts.some((item) => item.id === rawSort)
    ? (rawSort as AssetSort)
    : undefined;
  const rawPage = params.get('page') || '1';
  const page =
    /^\d+$/.test(rawPage) &&
    Number.isSafeInteger(Number(rawPage)) &&
    Number(rawPage) > 0
      ? Number(rawPage)
      : 1;
  let assetId: string | undefined;
  try {
    assetId = detail ? decodeURIComponent(detail[1]) : undefined;
  } catch {
    /* Invalid encoded path is an unknown route. */
  }
  const hit: AssetHit = {};
  if (detail && params.get('member'))
    hit.matched_asset_id = params.get('member') || undefined;
  for (const key of ['page_number', 'start_ms', 'end_ms'] as const) {
    const raw = params.get(key);
    const value = Number(raw);
    if (
      detail &&
      raw !== null &&
      /^\d+$/.test(raw) &&
      Number.isSafeInteger(value) &&
      (key !== 'page_number' || value > 0)
    )
      hit[key] = value;
  }
  const groupParams = [
    ...new Set(params.getAll('group_id').filter((id) => id !== '')),
  ];
  let groupIds: string[] | undefined;
  if (section === 'groups') {
    const pathGroup = group?.[1];
    if (pathGroup) {
      groupIds =
        groupParams.length > 0 && groupParams.includes(pathGroup)
          ? groupParams
          : [pathGroup];
    } else if (groupParams.length > 0) {
      groupIds = groupParams;
    }
  } else if (section === 'library') {
    groupIds = groupParams.length > 0 ? groupParams : ['default'];
  } else if (
    section === 'favorites' ||
    section === 'tags' ||
    section === 'characters'
  ) {
    groupIds = groupParams;
  }
  return {
    hit,
    section,
    context: {
      groupIds,
      mode,
      query: sourceId || tag || character ? '' : params.get('q') || '',
      tag: sourceId ? undefined : tag,
      character: sourceId ? undefined : character,
      favorites: section === 'favorites',
      personalized: section === 'recommendations' && !sourceId,
      ratings:
        selectedRatings?.length === ratings.length
          ? undefined
          : selectedRatings,
      hasCharacter,
      sort:
        section === 'library' || section === 'groups' || section === 'favorites'
          ? sort
          : undefined,
    },
    sourceId,
    assetId,
    viewer: Boolean(detail?.[2]),
    page,
    kind: kinds.find((kind) => kind.id === params.get('kind'))?.id ?? 'all',
    tagView:
      params.get('view') === 'list' || params.get('view') === 'graph'
        ? (params.get('view') as 'list' | 'graph')
        : 'cloud',
    known:
      Boolean(group) ||
      series ||
      pathname === '/' ||
      sections.includes(pathname.slice(1)) ||
      Boolean(
        detail &&
          assetId &&
          !assetId.includes('/') &&
          assetId !== '.' &&
          assetId !== '..',
      ),
  };
}

export function collectionURL(
  section: Section,
  context: SearchContext,
  page = 1,
  kind: Kind = 'all',
) {
  const params = new URLSearchParams();
  if (context.groupIds?.length) {
    const defaultOnly =
      section === 'library' &&
      context.groupIds.length === 1 &&
      context.groupIds[0] === 'default';
    if (!defaultOnly)
      for (const id of context.groupIds) params.append('group_id', id);
  }
  if (context.query) params.set('q', context.query);
  if (context.mode !== 'keyword') params.set('mode', context.mode);
  if (context.tag) params.set('tag', context.tag);
  if (context.character) params.set('character', context.character);
  if (context.source) params.set('source', context.source.asset_id);
  if (context.sort) params.set('sort', context.sort);
  if (kind !== 'all') params.set('kind', kind);
  if (context.ratings && context.ratings.length !== ratings.length)
    params.set(
      'ratings',
      context.ratings.length
        ? ratings.filter((r: Rating) => context.ratings?.includes(r)).join(',')
        : 'none',
    );
  if (context.hasCharacter && context.hasCharacter.length !== 2)
    params.set(
      'has_character',
      context.hasCharacter.length
        ? characterPresences
            .filter((value) => context.hasCharacter?.includes(value))
            .map(String)
            .join(',')
        : 'none',
    );
  if (page > 1) params.set('page', String(page));
  return `/${section}${section === 'groups' && context.groupIds?.[0] ? `/${context.groupIds[0]}` : ''}${params.size ? `?${params}` : ''}`;
}

export function assetURL(
  id: string,
  viewer: boolean,
  section: Section,
  context: SearchContext,
  page: number,
  kind: Kind,
  hit?: AssetHit,
) {
  const collection = collectionURL(section, context, page, kind);
  const params = new URLSearchParams(collection.split('?')[1]);
  if (section !== 'library') params.set('from', section);
  if (hit?.matched_asset_id) params.set('member', hit.matched_asset_id);
  for (const key of ['page_number', 'start_ms', 'end_ms'] as const) {
    if (hit?.[key] !== undefined) params.set(key, String(hit[key]));
  }
  return `/assets/${encodeURIComponent(id)}${viewer ? '/view' : ''}${params.size ? `?${params}` : ''}`;
}
