import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Link,
  useLocation,
  useNavigate,
  useNavigationType,
} from 'react-router';
import { AssetGroupsEditor } from './components/groups/AssetGroupsEditor';
import { GroupsPage } from './components/groups/GroupsPage';
import { AppHeader } from './components/library/AppHeader';
import { AssetDetails } from './components/library/AssetDetails';
import { AssetList } from './components/library/AssetList';
import { AssetViewer } from './components/library/AssetViewer';
import { LibraryToolbar } from './components/library/LibraryToolbar';
import { LoginPanel } from './components/library/LoginPanel';
import { RecommendationsHeader } from './components/library/RecommendationsHeader';
import { SearchForm } from './components/library/SearchForm';
import { SeriesAssetViewer } from './components/library/SeriesAssetViewer';
import { UploadControl } from './components/library/UploadControl';
import { UploadProgress } from './components/library/UploadProgress';
import { CharacterIcon } from './components/tags/CharacterIcon';
import { Button } from './components/ui/button';
import { NativeSelect } from './components/ui/native-select';
import { apiRequest, clearApiCache, isAbortError } from './lib/api';
import {
  type Asset,
  type AssetChanges,
  type AssetSort,
  allFiles,
  characterPresenceLabel,
  characterPresences,
  type HashStatus,
  type Job,
  type Kind,
  kindOf,
  kinds,
  type LibrarySort,
  type Me,
  type Mode,
  matchesCharacterPresence,
  pageSize,
  type Recommendation,
  type Rendition,
  ratingLabel,
  ratings,
  type SearchContext,
  type View,
} from './lib/assets';
import { loadSeriesPage, loadTagsPage } from './lib/pageModules';
import {
  assetURL,
  collectionURL,
  parseRoute,
  type Section,
} from './lib/routes';
import {
  filterDuplicateUploadFiles,
  type UploadTask,
  uploadFile,
} from './lib/uploads';

declare const __OCMS_VERSION__: string;

type ExplorationSnapshot = {
  assets: Asset[];
  page: number;
  total: number | null;
  selected: Asset | null;
  context: SearchContext;
  kind: Kind;
  query: string;
  mode: Mode;
  groupIds: string[];
  hashStatus: HashStatus | null;
};

const SeriesPage = lazy(loadSeriesPage);
const TagsPage = lazy(loadTagsPage);

const viewStorageKey = 'ocms.library.view';

// Polling responses contain JSON values; retain references when nothing changed.
function retainUnchanged<T>(current: T, next: T): T {
  return JSON.stringify(current) === JSON.stringify(next) ? current : next;
}

function savedView(): View {
  try {
    const value = localStorage.getItem(viewStorageKey);
    if (value === 'grid' || value === 'detailed-grid' || value === 'list')
      return value;
  } catch {
    // Storage may be disabled in the browser; keep the default view usable.
  }
  return 'list';
}

export function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const route = parseRoute(location.pathname, location.search);
  const [section, setSection] = useState<Section>(route.section);
  const [assetMissing, setAssetMissing] = useState(false);
  const [assetLoadFailed, setAssetLoadFailed] = useState(false);
  const snapshots = useRef(new Map<string, ExplorationSnapshot>());
  const loadedCollection = useRef('');
  const readyRoute = useRef('');
  const capturedSnapshot = useRef<string | null>(null);
  const focusAfterClose = useRef<string | null>(null);
  const focusViewerTrigger = useRef(false);
  const historyEntries = useRef<string[]>([location.key]);
  const historyPosition = useRef(0);
  useLayoutEffect(() => {
    const entries = historyEntries.current;
    const found = entries.indexOf(location.key);
    if (found >= 0) historyPosition.current = found;
    else if (navigationType === 'REPLACE')
      entries[historyPosition.current] = location.key;
    else {
      entries.splice(historyPosition.current + 1);
      entries.push(location.key);
      historyPosition.current = entries.length - 1;
    }
  }, [location.key, navigationType]);
  const lastPrincipal = useRef<string | undefined>(undefined);

  const [favoriteBusy, setFavoriteBusy] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const favoritePending = useRef(new Set<string>());
  const collectionRef = useRef({
    context: allFiles,
    page: 1,
    kind: 'all' as Kind,
  });
  const sectionRef = useRef(section);
  const [me, setMe] = useState<Me | null>(null);
  const [characterIcon, setCharacterIcon] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [dev, setDev] = useState(false);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState<number | null>(null);
  const [selected, setSelected] = useState<Asset | null>(null);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerMoving, setViewerMoving] = useState(false);
  const [renditions, setRenditions] = useState<Rendition[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [previewAsset, setPreviewAsset] = useState<Asset | null>(null);
  const [seriesEditable, setSeriesEditable] = useState(false);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<Mode>('keyword');
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [context, setContext] = useState<SearchContext>(allFiles);
  const [kind, setKind] = useState<Kind>('all');
  const [view, setView] = useState<View>(savedView);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [recommendationFailed, setRecommendationFailed] = useState(false);
  const [hashStatus, setHashStatus] = useState<HashStatus | null>(null);
  const related = context.mode === 'recommendation';
  const personal = Boolean(context.personalized && !context.source);
  const [searching, setSearching] = useState(false);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);
  const uploadRunning = useRef(false);
  const uploadAbort = useRef<AbortController | null>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const detailTitle = useRef<HTMLHeadingElement>(null);
  const fileList = useRef<HTMLElement>(null);
  const requestVersion = useRef(0);
  const metadataVersion = useRef(0);
  const selectedId = useRef(selected?.asset_id);
  selectedId.current = selected?.asset_id;
  sectionRef.current = section;

  useEffect(() => {
    try {
      localStorage.setItem(viewStorageKey, view);
    } catch {
      // View changes still work when storage is unavailable or full.
    }
  }, [view]);

  function request<T = unknown>(path: string, init: RequestInit = {}) {
    return apiRequest<T>(path, init, me?.csrf_token ?? '');
  }

  async function refresh(
    next: SearchContext = context,
    nextPage = page,
    nextKind: Kind = kind,
    preserveSession = false,
    signal?: AbortSignal,
  ): Promise<Asset[] | undefined> {
    const withSignal = (init: RequestInit = {}): RequestInit =>
      signal ? { ...init, signal } : init;
    collectionRef.current = { context: next, page: nextPage, kind: nextKind };
    const version = ++requestVersion.current;
    setError('');
    setSearching(true);
    setRecommendationFailed(false);
    try {
      let res: {
        assets: Asset[];
        total?: number;
        hash_status?: HashStatus;
        session_id?: string;
        status?: 'ready' | 'insufficient_information';
      };
      if (next.personalized && !next.source) {
        const reuse = preserveSession && next.sessionId;
        if (!reuse) nextPage = 1;
        const params = new URLSearchParams({
          kind: nextKind,
          ...(next.ratings ? { ratings: next.ratings.join(',') } : {}),
          ...(next.hasCharacter
            ? { has_character: next.hasCharacter.join(',') }
            : {}),
          ...(reuse ? { session_id: reuse, page: String(nextPage) } : {}),
        });
        res = await request(`/api/v1/recommendations?${params}`, withSignal());
        next = {
          ...next,
          sessionId: res.session_id,
          recommendationStatus: res.status,
        };
      } else if (next.source) {
        const params = new URLSearchParams();
        for (const id of next.groupIds ?? []) params.append('group_id', id);
        if (next.favorites) params.set('favorites', 'true');
        if (next.ratings) params.set('ratings', next.ratings.join(','));
        if (next.hasCharacter)
          params.set('has_character', next.hasCharacter.join(','));
        res = await request(
          `/api/v1/assets/${next.source.asset_id}/${next.mode === 'recommendation' ? 'recommendations' : next.mode === 'perceptual' ? 'similar' : 'duplicates'}${params.size ? `?${params}` : ''}`,
          withSignal(),
        );
      } else if (next.query && !next.tag && !next.character) {
        res = await request(
          '/api/v1/search',
          withSignal({
            method: 'POST',
            body: JSON.stringify({
              ...(next.groupIds?.length
                ? {
                    group_id:
                      next.groupIds.length === 1
                        ? next.groupIds[0]
                        : next.groupIds,
                  }
                : {}),
              query: next.query,
              mode: next.mode,
              limit: 200,
              media_types:
                nextKind === 'all'
                  ? undefined
                  : [nextKind === 'document' ? 'pdf' : nextKind],
              ratings: next.ratings,
              ...(next.hasCharacter
                ? { has_character: next.hasCharacter }
                : {}),
              ...(next.favorites ? { favorites: true } : {}),
            }),
          }),
        );
      } else {
        const params = new URLSearchParams();
        for (const id of next.groupIds ?? []) params.append('group_id', id);
        if (next.favorites) params.set('favorites', 'true');
        if (next.tag) params.set('tag', next.tag);
        if (next.character) params.set('character', next.character);
        if (next.ratings) params.set('ratings', next.ratings.join(','));
        if (next.hasCharacter)
          params.set('has_character', next.hasCharacter.join(','));
        if (next.sort) params.set('sort', next.sort);
        params.set('limit', String(pageSize));
        params.set('offset', String((nextPage - 1) * pageSize));
        if (nextKind !== 'all') params.set('kind', nextKind);
        res = await request(`/api/v1/assets?${params}`, withSignal());
        if (
          version === requestVersion.current &&
          res.total !== undefined &&
          nextPage > 1 &&
          res.total <= (nextPage - 1) * pageSize
        ) {
          const correctedPage = Math.max(1, Math.ceil(res.total / pageSize));
          const result = await refresh(
            next,
            correctedPage,
            nextKind,
            false,
            signal,
          );
          if (version + 1 === requestVersion.current) {
            navigate(
              route.assetId
                ? assetURL(
                    route.assetId,
                    route.viewer,
                    section,
                    next,
                    correctedPage,
                    nextKind,
                  )
                : collectionURL(section, next, correctedPage, nextKind),
              { replace: true, state: location.state },
            );
          }
          return result;
        }
      }
      let correctedResultPage = false;
      if (next.source || (next.query && !next.tag && !next.character)) {
        const count = res.assets.filter(
          (asset) =>
            (nextKind === 'all' || kindOf(asset) === nextKind) &&
            (!next.ratings ||
              next.ratings.includes(asset.rating ?? 'unrated')) &&
            matchesCharacterPresence(asset, next.hasCharacter),
        ).length;
        const lastPage = Math.max(1, Math.ceil(count / pageSize));
        if (nextPage > lastPage) {
          nextPage = lastPage;
          correctedResultPage = true;
        }
      }
      if (version === requestVersion.current) {
        setAssets(res.assets);
        setHashStatus(res.hash_status ?? null);
        setTotal(res.total ?? null);
        setPage(nextPage);
        if (
          route.page !== nextPage &&
          (next.personalized || correctedResultPage)
        ) {
          navigate(
            route.assetId
              ? assetURL(
                  route.assetId,
                  route.viewer,
                  section,
                  next,
                  nextPage,
                  nextKind,
                )
              : collectionURL(section, next, nextPage, nextKind),
            { replace: true, state: location.state },
          );
        }
        setKind(nextKind);
        setContext(next);
        collectionRef.current = {
          context: next,
          page: nextPage,
          kind: nextKind,
        };
        return res.assets;
      }
    } catch (error) {
      if (isAbortError(error)) return;
      if (version === requestVersion.current) {
        setRecommendationFailed(
          next.mode === 'recommendation' || Boolean(next.personalized),
        );
        if (next.personalized) {
          setAssets([]);
          setTotal(null);
          setSelected(null);
          setPage(1);
        }
        throw error;
      }
    } finally {
      if (version === requestVersion.current) {
        setSearching(false);
      }
    }
  }
  useEffect(() => {
    fetch('/auth/config')
      .then((r) => r.json())
      .then((c) => setDev(c.development))
      .catch(() => setError('接続できません'));
    let controller: AbortController | undefined;
    function checkSession() {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      void fetch('/api/v1/me', { signal, cache: 'no-store' })
        .then((response) => (response.ok ? response.json() : null))
        .then((identity: Me | null) => {
          if (!signal.aborted) setMe(identity);
        })
        .catch(() => {
          if (!signal.aborted) {
            setMe(null);
            setError('接続できません');
          }
        })
        .finally(() => {
          if (!signal.aborted) {
            controller = undefined;
            setAuthLoading(false);
          }
        });
    }
    function restore(event: PageTransitionEvent) {
      if (!event.persisted) return;
      // A restored document can outlive its session and the ACLs it displayed.
      // Reuse the document/modules, but discard authenticated UI snapshots.
      ++requestVersion.current;
      snapshots.current.clear();
      loadedCollection.current = '';
      setMe(null);
      setAuthLoading(true);
      setAssets([]);
      setSelected(null);
      setViewerOpen(false);
      checkSession();
    }
    checkSession();
    window.addEventListener('pageshow', restore);
    return () => {
      controller?.abort();
      window.removeEventListener('pageshow', restore);
    };
  }, []);
  const principal = me?.principal_id;
  useEffect(() => {
    const character = context.character;
    if (!character || !principal) {
      setCharacterIcon(null);
      return;
    }
    const controller = new AbortController();
    void fetch(
      `/api/v1/characters/icon?name=${encodeURIComponent(character)}`,
      {
        signal: controller.signal,
        cache: 'no-store',
      },
    )
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { icon_asset_id?: string } | null) => {
        if (!controller.signal.aborted)
          setCharacterIcon(data?.icon_asset_id ?? null);
      })
      .catch(() => {
        if (!controller.signal.aborted) setCharacterIcon(null);
      });
    return () => controller.abort();
  }, [context.character, principal]);
  const liveSnapshot = useRef<ExplorationSnapshot>({
    assets,
    page,
    total,
    selected,
    context,
    kind,
    query,
    mode,
    groupIds: selectedGroupIds,
    hashStatus,
  });
  liveSnapshot.current = {
    assets,
    page,
    total,
    selected,
    context,
    kind,
    query,
    mode,
    groupIds: selectedGroupIds,
    hashStatus,
  };

  useLayoutEffect(() => {
    const key = location.key;
    return () => {
      if (capturedSnapshot.current !== key)
        snapshots.current.set(key, liveSnapshot.current);
      if (capturedSnapshot.current === key) capturedSnapshot.current = null;
    };
  }, [location.key]);

  // URL transitions own collection loading. Ordinary refreshes keep the current URL.
  // biome-ignore lint/correctness/useExhaustiveDependencies: Run once per navigation or authenticated session, not on collection state updates.
  useEffect(() => {
    const { principal_id: principal } = me ?? {};
    const principalChanged = lastPrincipal.current !== principal;
    if (principalChanged) {
      snapshots.current.clear();
      loadedCollection.current = '';
      clearApiCache();
      lastPrincipal.current = principal;
    }
    if (location.pathname === '/') {
      navigate(`/library${location.search}`, { replace: true });
      return;
    }
    const legacySeries = /^\/series\/([^/]+)(\/view)?$/.exec(location.pathname);
    if (legacySeries && legacySeries[1] !== 'new') {
      const hit = new URLSearchParams();
      const previous = new URLSearchParams(location.search);
      for (const key of ['member', 'page_number', 'start_ms', 'end_ms']) {
        const value = previous.get(key);
        if (value !== null) hit.set(key, value);
      }
      navigate(
        `/assets/${legacySeries[1]}${legacySeries[2] || ''}${hit.size ? `?${hit}` : ''}`,
        { replace: true, state: location.state },
      );
      return;
    }
    ++requestVersion.current;
    readyRoute.current = '';
    setSearching(true);
    setError('');
    setAssetMissing(false);
    setAssetLoadFailed(false);
    setSection(route.section);
    setViewerLoading(Boolean(me && route.known && route.viewer));
    // Keep the modal mounted while the next authorized asset is fetched.
    if (principalChanged || !me || !route.known || !route.viewer) {
      setViewerOpen(false);
      setSelected(null);
    }
    if (!me || !route.known) {
      setSearching(false);
      return;
    }
    if (route.section === 'series') snapshots.current.clear();
    if (
      (route.section === 'groups' && !route.context.groupIds?.length) ||
      route.section === 'series' ||
      route.section === 'tags' ||
      route.section === 'characters'
    ) {
      loadedCollection.current = '';
      setSearching(false);
      return;
    }
    let active = true;
    const isActive = () => active;
    const cached =
      navigationType === 'POP'
        ? snapshots.current.get(location.key)
        : undefined;
    setQuery(cached?.query ?? route.context.query);
    setMode(
      cached?.mode ??
        (route.context.mode === 'recommendation'
          ? 'keyword'
          : route.context.mode),
    );
    setSelectedGroupIds(cached?.groupIds ?? route.context.groupIds ?? []);
    const loadController = new AbortController();
    const load = async () => {
      let next = {
        ...route.context,
        ...(route.context.personalized && cached?.context.personalized
          ? {
              sessionId: cached.context.sessionId,
              recommendationStatus: cached.context.recommendationStatus,
            }
          : {}),
      };
      const previous =
        snapshots.current.get(location.state?.previousKey) ??
        liveSnapshot.current;
      if (
        !cached &&
        next.personalized &&
        previous.context.personalized &&
        previous.kind === route.kind &&
        JSON.stringify(previous.context.ratings) ===
          JSON.stringify(next.ratings) &&
        JSON.stringify(previous.context.hasCharacter) ===
          JSON.stringify(next.hasCharacter)
      ) {
        next = { ...next, sessionId: previous.context.sessionId };
      }
      if (route.sourceId) {
        try {
          const source =
            liveSnapshot.current.context.source?.asset_id === route.sourceId
              ? liveSnapshot.current.context.source
              : await request<Asset>(
                  `/api/v1/assets/${encodeURIComponent(route.sourceId)}`,
                  { signal: loadController.signal },
                );
          if (!active) return;
          next = { ...next, source };
        } catch (error) {
          if (active) {
            const status = (error as { status?: number }).status;
            setSelected(null);
            setViewerOpen(false);
            setAssetMissing(status === 404 || status === 403);
            setAssetLoadFailed(status !== 404 && status !== 403);
            setSearching(false);
          }
          return;
        }
      }
      const collectionKey = collectionURL(
        route.section,
        next,
        route.page,
        route.kind,
      );
      const canonical = route.assetId
        ? assetURL(
            route.assetId,
            route.viewer,
            route.section,
            next,
            route.page,
            route.kind,
            route.hit,
          )
        : collectionKey;
      if (canonical !== location.pathname + location.search) {
        navigate(canonical, { replace: true, state: location.state });
        return;
      }
      setContext(next);
      setKind(route.kind);
      setPage(route.page);
      const sameCollection = loadedCollection.current === collectionKey;
      if (cached && !sameCollection) {
        setAssets(cached.assets);
        setTotal(cached.total);
        setHashStatus(cached.hashStatus);
        setPage(route.page);
        setKind(route.kind);
        setContext(next);
      }
      if (!sameCollection) {
        if (!cached && (next.mode === 'recommendation' || next.personalized)) {
          setAssets([]);
          setTotal(null);
          setHashStatus(null);
        }
        loadedCollection.current = '';
        const result = await refresh(
          next,
          route.page,
          route.kind,
          Boolean(next.sessionId),
          loadController.signal,
        );
        if (!active) return;
        if (!result) return;
        loadedCollection.current = collectionKey;
      }
      readyRoute.current = location.key;
      setSearching(false);
      if (route.assetId) {
        try {
          const asset = await request<Asset>(
            `/api/v1/assets/${encodeURIComponent(route.assetId)}`,
            { signal: loadController.signal },
          );
          if (!active) return;
          if (asset.composite_id) {
            navigate(
              assetURL(
                asset.composite_id,
                route.viewer,
                route.section,
                next,
                route.page,
                route.kind,
                { ...route.hit, matched_asset_id: asset.asset_id },
              ),
              { replace: true, state: location.state },
            );
            return;
          }
          const match = liveSnapshot.current.assets.find(
            (item) => item.asset_id === route.assetId,
          );
          setSelected({ ...match, ...asset, ...route.hit });
          setViewerOpen(route.viewer);
        } catch (error) {
          if (active) {
            const status = (error as { status?: number }).status;
            setSelected(null);
            setViewerOpen(false);
            setAssetMissing(status === 404 || status === 403);
            setAssetLoadFailed(status !== 404 && status !== 403);
            setSearching(false);
          }
        }
      }
    };
    void load()
      .catch((error: Error) => {
        if (isAbortError(error)) return;
        if (isActive()) {
          setSelected(null);
          setViewerOpen(false);
          setSearching(false);
          loadedCollection.current = '';
          setError(error.message);
        }
      })
      .finally(() => {
        if (active) setViewerLoading(false);
      });
    // The request version invalidates old collection responses immediately on navigation.
    return () => {
      active = false;
      loadController.abort();
      ++requestVersion.current;
    };
  }, [location.key, me]);

  function goCollection(
    next: SearchContext,
    nextPage = 1,
    nextKind: Kind = 'all',
    nextSection: Section = section,
    keepSelection = false,
  ) {
    if (
      nextSection === section &&
      (section === 'library' || section === 'groups' || section === 'favorites')
    )
      next = { ...next, groupIds: next.groupIds ?? context.groupIds };
    const pageGroup = context.groupIds?.[0];
    if (
      nextSection === 'groups' &&
      next.groupIds &&
      pageGroup &&
      next.groupIds.includes(pageGroup) &&
      next.groupIds[0] !== pageGroup
    )
      next = {
        ...next,
        groupIds: [
          pageGroup,
          ...next.groupIds.filter((id) => id !== pageGroup),
        ],
      };
    snapshots.current.set(location.key, liveSnapshot.current);
    capturedSnapshot.current = location.key;
    setContext(next);
    setSelectedGroupIds(next.groupIds ?? []);
    setKind(nextKind);
    setPage(nextPage);
    setSearching(true);
    if (next.mode === 'recommendation' || next.personalized) {
      setAssets([]);
      setTotal(null);
    }
    const explorationReturn =
      next.source && next.source.asset_id !== context.source?.asset_id
        ? { url: location.pathname + location.search, key: location.key }
        : location.state?.explorationReturn;
    navigate(
      keepSelection && selected
        ? assetURL(
            selected.asset_id,
            false,
            nextSection,
            next,
            nextPage,
            nextKind,
          )
        : collectionURL(nextSection, next, nextPage, nextKind),
      {
        state: {
          closeTo: keepSelection
            ? undefined
            : location.pathname + location.search,
          explorationReturn,
          previousKey: location.key,
        },
      },
    );
  }

  function goAsset(
    asset: Asset,
    viewer = false,
    replace = false,
    nextPage = page,
  ) {
    snapshots.current.set(location.key, liveSnapshot.current);
    capturedSnapshot.current = location.key;
    const parent = location.pathname + location.search;
    navigate(
      assetURL(
        asset.asset_id,
        viewer,
        section,
        context,
        nextPage,
        kind,
        asset.series_kind ? asset : undefined,
      ),
      {
        replace,
        state: {
          closeTo: replace ? location.state?.closeTo : parent,
          explorationReturn: location.state?.explorationReturn,
          viewerMoved: replace,
        },
      },
    );
  }

  function closeAsset(viewer = false) {
    if (viewer) focusViewerTrigger.current = true;
    const fallback =
      viewer && selected
        ? assetURL(selected.asset_id, false, section, context, page, kind)
        : collectionURL(section, context, page, kind);
    const parent = location.state?.closeTo;
    if (parent && !location.state?.viewerMoved) navigate(-1);
    else
      navigate(fallback, {
        replace: true,
        state: { explorationReturn: location.state?.explorationReturn },
      });
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: Focus only when the selected asset changes, not on polling updates.
  useEffect(() => {
    if (selected && !viewerOpen && window.innerWidth <= 800)
      detailTitle.current?.focus();
  }, [selected?.asset_id, viewerOpen]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Keep the polling lease tied to asset identity and authentication, not status updates.
  useEffect(() => {
    setRenditions([]);
    setJobs([]);
    setPreviewAsset(null);
    setSeriesEditable(false);
    setNotice('');
    if (!selected || !me) return;
    let active = true;
    let timer: number | undefined;
    let needsPolling = false;
    const controller = new AbortController();
    const get = <T,>(path: string) =>
      request<T>(path, { signal: controller.signal });
    const update = async () => {
      const version = metadataVersion.current;
      let ds: { renditions: Rendition[] };
      let js: { jobs: Job[] };
      let asset: Asset & { editable?: boolean };
      let preview: Asset | null = null;
      if (selected.series_kind) {
        asset = await get<Asset & { editable?: boolean }>(
          `/api/v1/series/${selected.asset_id}`,
        );
        const previewID =
          selected.matched_asset_id &&
          asset.blob_asset_ids?.includes(selected.matched_asset_id)
            ? selected.matched_asset_id
            : asset.cover_asset_id;
        if (previewID) {
          preview = await get<Asset>(`/api/v1/assets/${previewID}`);
          ds = await get<{ renditions: Rendition[] }>(
            `/api/v1/assets/${previewID}/renditions`,
          );
        } else ds = { renditions: [] };
        js = { jobs: [] };
      } else {
        const [renditionResult, jobResult, assetResult] =
          await Promise.allSettled([
            get<{ renditions: Rendition[] }>(
              `/api/v1/assets/${selected.asset_id}/renditions`,
            ),
            get<{ jobs: Job[] }>(`/api/v1/assets/${selected.asset_id}/jobs`),
            get<Asset & { editable?: boolean }>(
              `/api/v1/assets/${selected.asset_id}`,
            ),
          ]);
        if (renditionResult.status === 'rejected') throw renditionResult.reason;
        if (jobResult.status === 'rejected') throw jobResult.reason;
        if (assetResult.status === 'rejected') throw assetResult.reason;
        ds = renditionResult.value;
        js = jobResult.value;
        asset = assetResult.value;
      }
      needsPolling = selected.series_kind
        ? false
        : ['pending', 'uploading', 'stored', 'processing'].includes(
            asset.status,
          ) ||
          (js.jobs ?? []).some((job) =>
            ['queued', 'running', 'retry'].includes(job.status),
          );
      if (active && version === metadataVersion.current) {
        setRenditions((current) => retainUnchanged(current, ds.renditions));
        setJobs((current) => retainUnchanged(current, js.jobs));
        setPreviewAsset((current) => retainUnchanged(current, preview));
        setSeriesEditable(Boolean(asset.editable));
        setSelected((current) =>
          current
            ? retainUnchanged(current, {
                ...current,
                ...(current.series_kind
                  ? {
                      tags: asset.tags,
                      characters: asset.characters,
                      cover_asset_id: asset.cover_asset_id,
                      member_ids: asset.member_ids,
                      series_version: asset.series_version,
                    }
                  : {}),
                status: asset.status,
                rating: asset.rating,
              })
            : null,
        );
        setAssets((current) => {
          const next = current.map((a) =>
            a.asset_id === asset.asset_id
              ? retainUnchanged(a, {
                  ...a,
                  status: asset.status,
                  rating: asset.rating,
                })
              : a,
          );
          return next.every((a, index) => a === current[index])
            ? current
            : next;
        });
      }
    };
    const handleFailure = (
      error: Error & { status?: number },
      initial = false,
    ): boolean => {
      if (!active) return false;
      if (error.status === 401) {
        setMe(null);
        setError(error.message);
        return false;
      }
      if (error.status === 404 || error.status === 403) {
        snapshots.current.clear();
        setSelected(null);
        setViewerOpen(false);
        setAssetMissing(true);
        return false;
      }
      if (initial && !['pending', 'uploading'].includes(selected.status)) {
        setError(error.message);
      }
      return true;
    };
    const schedule = () => {
      if (!active || !needsPolling || document.hidden) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void poll(), 5000);
    };
    const poll = async (initial = false) => {
      try {
        await update();
      } catch (error) {
        if (!handleFailure(error as Error & { status?: number }, initial)) {
          needsPolling = false;
        }
      } finally {
        schedule();
      }
    };
    const onVisibility = () => {
      if (document.hidden) {
        window.clearTimeout(timer);
        timer = undefined;
      } else if (active && needsPolling && timer === undefined) {
        void poll();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    void poll(true);
    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [selected?.asset_id, me]);

  async function processUploads(tasks: UploadTask[], filterDuplicates = false) {
    if (!me || uploadRunning.current) return;
    uploadRunning.current = true;
    const controller = new AbortController();
    uploadAbort.current = controller;
    setError('');
    setProgress(0);
    const update = () => setUploadTasks((current) => [...current]);
    let nextTask = 0;
    const worker = async () => {
      while (nextTask < tasks.length) {
        const task = tasks[nextTask++];
        task.state = 'uploading';
        update();
        try {
          await uploadFile(
            task,
            me.csrf_token,
            request,
            (value) => {
              task.progress = value;
              setProgress(value);
              update();
            },
            controller.signal,
          );
          task.state = 'completed';
        } catch {
          task.state = 'failed';
        }
        update();
      }
    };
    try {
      if (filterDuplicates) {
        const retained = new Set(
          await filterDuplicateUploadFiles(tasks.map((task) => task.file)),
        );
        tasks = tasks.filter((task) => retained.has(task.file));
        setUploadTasks(tasks);
      }
      await Promise.all(
        Array.from({ length: Math.min(10, tasks.length) }, () => worker()),
      );
      const lastAsset = [...tasks]
        .reverse()
        .find((task) => task.state === 'completed')?.session?.asset_id;
      if (lastAsset) {
        const asset = await request<Asset>(`/api/v1/assets/${lastAsset}`);
        const destination =
          tasks.find((task) => task.session?.asset_id === lastAsset)?.groupId ??
          'default';
        loadedCollection.current = '';
        navigate(
          assetURL(
            asset.asset_id,
            false,
            destination === 'default' ? 'library' : 'groups',
            {
              ...allFiles,
              groupIds: [destination],
            },
            1,
            'all',
          ),
        );
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      uploadAbort.current = null;
      uploadRunning.current = false;
      setProgress(null);
    }
  }

  function cancelUploads() {
    uploadAbort.current?.abort();
  }

  function upload(files: File[]) {
    if (uploadRunning.current) return;
    const tasks: UploadTask[] = files.map((file) => ({
      id: crypto.randomUUID(),
      groupId: context.groupIds?.[0] ?? 'default',
      file,
      state: 'waiting',
      progress: 0,
    }));
    setUploadTasks([]);
    void processUploads(tasks, true);
  }

  const run = (action: () => Promise<unknown>) =>
    action().catch((e) => setError(e.message));

  function refreshCollection() {
    if (readyRoute.current !== location.key) {
      navigate(location.pathname + location.search, {
        replace: true,
        state: location.state,
      });
      return;
    }
    run(() => refresh(context, page, kind));
  }

  const reset = () => {
    goCollection({
      ...allFiles,
      favorites: section === 'favorites',
      groupIds: context.groupIds,
    });
  };

  const compare = (comparison: Mode) => {
    if (!selected) return;
    goCollection(
      {
        mode: comparison,
        query: '',
        source: selected,
        ratings: context.ratings,
        hasCharacter: context.hasCharacter,
        favorites: context.favorites,
        groupIds: context.groupIds,
      },
      1,
      'all',
      section,
      true,
    );
  };

  function openRecommendations() {
    if (!selected) return;
    goCollection({
      mode: 'recommendation',
      query: '',
      source: selected,
      ratings: context.ratings,
      hasCharacter: context.hasCharacter,
    });
  }

  function backFromRecommendations() {
    const target = location.state?.explorationReturn;
    const index = target ? historyEntries.current.indexOf(target.key) : -1;
    if (index >= 0 && index < historyPosition.current)
      navigate(index - historyPosition.current);
    else if (target) navigate(target.url, { replace: true });
    else
      navigate(
        collectionURL(section, {
          ...allFiles,
          favorites: context.favorites,
          groupIds: context.groupIds,
          personalized: section === 'recommendations',
        }),
        { replace: true },
      );
  }

  const visibleAssets = useMemo(
    () =>
      assets.filter(
        (a) =>
          (kind === 'all' || kindOf(a) === kind) &&
          (!context.ratings ||
            context.ratings.includes(a.rating ?? 'unrated')) &&
          matchesCharacterPresence(a, context.hasCharacter),
      ),
    [assets, kind, context.ratings, context.hasCharacter],
  );
  const isResult = Boolean(
    (context.query && !context.tag && !context.character) || context.source,
  );
  const resultCount =
    !isResult && total !== null ? total : visibleAssets.length;
  const pageCount = Math.max(1, Math.ceil(resultCount / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageAssets = useMemo(
    () =>
      !isResult && total !== null
        ? visibleAssets
        : visibleAssets.slice(
            (currentPage - 1) * pageSize,
            currentPage * pageSize,
          ),
    [isResult, total, visibleAssets, currentPage],
  );

  const sortValue: LibrarySort =
    context.sort ??
    (section === 'favorites' ? 'favorite_desc' : 'created_desc');

  const selectedIndex = pageAssets.findIndex(
    (asset) => asset.asset_id === selected?.asset_id,
  );

  function changePage(nextPage: number) {
    goCollection(context, nextPage, kind, section, true);
    fileList.current?.scrollIntoView({ block: 'start' });
    fileList.current?.focus({ preventScroll: true });
  }

  function openViewer(asset: Asset) {
    goAsset(asset, true);
  }

  async function moveViewer(direction: number) {
    if (!selected || viewerMoving || viewerLoading) return;
    const index = selectedIndex;
    const next = pageAssets[index + direction];
    if (next) {
      goAsset(next, true, true);
      return;
    }
    const nextPage = currentPage + direction;
    if (index < 0 || nextPage < 1 || nextPage > pageCount) return;
    setViewerMoving(true);
    try {
      if (!isResult && total !== null) {
        const items = await refresh(context, nextPage, kind, true);
        if (items?.length)
          goAsset(
            direction > 0 ? items[0] : items[items.length - 1],
            true,
            true,
            nextPage,
          );
      } else {
        const items = visibleAssets.slice(
          (nextPage - 1) * pageSize,
          nextPage * pageSize,
        );
        goAsset(
          direction > 0 ? items[0] : items[items.length - 1],
          true,
          true,
          nextPage,
        );
      }
    } catch {
      setError('次のファイルを読み込めません。再度お試しください。');
    } finally {
      setViewerMoving(false);
    }
  }

  function logout() {
    run(async () => {
      await request('/auth/logout', { method: 'POST' });
      clearApiCache();
      ++requestVersion.current;
      setMe(null);
      setSection('library');
      setAssets([]);
      setSelected(null);
      setContext(allFiles);
      setQuery('');
      setNotice('');
      snapshots.current.clear();
      navigate('/library', { replace: true });
    });
  }

  function devLogin(user: string) {
    run(async () => {
      const response = await fetch('/auth/dev-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user }),
      });
      if (!response.ok) throw new Error('ログインに失敗しました');
      window.location.reload();
    });
  }

  function search() {
    const trimmed = query.trim();
    goCollection(
      {
        ...context,
        mode,
        query: trimmed,
        ...(trimmed ? { tag: undefined, character: undefined } : {}),
        favorites: section === 'favorites',
        ratings: context.ratings,
        groupIds: selectedGroupIds,
      },
      1,
      kind,
    );
  }

  function openMetadataFilter(
    field: 'tag' | 'character',
    name: string,
    groupIds?: string[],
  ) {
    goCollection(
      {
        mode: 'keyword',
        query: '',
        [field]: name,
        sort: context.sort,
        groupIds:
          groupIds ??
          (section === 'library' ||
          section === 'groups' ||
          section === 'tags' ||
          section === 'characters'
            ? context.groupIds
            : undefined),
      },
      1,
      'all',
      section === 'groups' ? 'groups' : 'library',
    );
  }

  function changeKind(nextKind: Kind) {
    goCollection(context, 1, nextKind, section, true);
  }

  function changeSort(nextSort: LibrarySort) {
    const next: AssetSort | undefined =
      nextSort === 'favorite_desc' ||
      (nextSort === 'created_desc' && section !== 'favorites')
        ? undefined
        : nextSort;
    if (next === context.sort) return;
    goCollection({ ...context, sort: next }, 1, kind, section, true);
  }

  useEffect(() => {
    if (
      searching ||
      route.assetId ||
      !focusAfterClose.current ||
      readyRoute.current !== location.key
    )
      return;
    const id = focusAfterClose.current;
    const index = pageAssets.findIndex((asset) => asset.asset_id === id);
    fileList.current
      ?.querySelectorAll<HTMLButtonElement>('.file')
      [Math.max(0, index)]?.focus();
    focusAfterClose.current = null;
  }, [searching, route.assetId, pageAssets, location.key]);

  useEffect(() => {
    if (!viewerOpen && selected && focusViewerTrigger.current) {
      document.querySelector<HTMLButtonElement>('button.preview')?.focus();
      focusViewerTrigger.current = false;
    }
  }, [viewerOpen, selected]);

  function closeDetail() {
    focusAfterClose.current = selected?.asset_id ?? null;
    closeAsset();
  }

  async function toggleFavorite(asset: Asset) {
    const id = asset.asset_id;
    if (favoritePending.current.has(id)) return;
    favoritePending.current.add(id);
    setFavoriteBusy(new Set(favoritePending.current));
    setError('');
    try {
      await request(`/api/v1/assets/${id}/favorite`, {
        method: asset.is_favorite ? 'DELETE' : 'PUT',
      });
      snapshots.current.clear();
      const update = (a: Asset) =>
        a.asset_id === id ? { ...a, is_favorite: !asset.is_favorite } : a;
      setAssets((current) => current.map(update));
      setSelected((current) => (current ? update(current) : current));
      if (sectionRef.current === 'favorites') {
        try {
          const latest = collectionRef.current;
          await refresh(latest.context, latest.page, latest.kind);
        } catch {
          setError(
            'お気に入りは保存しましたが、一覧を更新できませんでした。更新ボタンで再取得してください。',
          );
        }
      }
    } catch {
      setError('お気に入りを保存できませんでした。再度お試しください。');
    } finally {
      favoritePending.current.delete(id);
      setFavoriteBusy(new Set(favoritePending.current));
    }
  }

  async function saveMetadata(changes: AssetChanges): Promise<Asset> {
    if (!selected) throw new Error('ファイルを選択してください');
    ++metadataVersion.current;
    const assetId = selected.asset_id;
    const version = requestVersion.current;
    const updated = await request<Asset>(`/api/v1/assets/${assetId}`, {
      method: 'PATCH',
      body: JSON.stringify(changes),
    });
    ++metadataVersion.current;
    snapshots.current.clear();
    const metadata = {
      filename: updated.filename,
      tags: updated.tags,
      characters: updated.characters,
      rating: updated.rating,
    };
    setSelected((current) =>
      current?.asset_id === assetId ? { ...current, ...metadata } : current,
    );
    setAssets((current) =>
      current.map((a) => (a.asset_id === assetId ? { ...a, ...metadata } : a)),
    );
    setContext((current) =>
      current.source?.asset_id === assetId
        ? { ...current, source: { ...current.source, ...metadata } }
        : current,
    );
    // Unfiltered library rows already contain the saved metadata. Requery only
    // when the edit can affect membership or ranking of the current results.
    const affectsResults = Boolean(
      context.query ||
        context.tag ||
        context.character ||
        context.source ||
        context.personalized ||
        context.sort === 'updated_desc' ||
        context.sort === 'updated_asc' ||
        (context.ratings && changes.rating !== undefined) ||
        (context.hasCharacter && changes.characters !== undefined),
    );
    if (
      affectsResults &&
      selectedId.current === assetId &&
      requestVersion.current === version
    ) {
      const next =
        context.source?.asset_id === assetId
          ? { ...context, source: { ...context.source, ...metadata } }
          : context;
      void refresh(next, page, kind).catch(() => {
        if (selectedId.current === assetId) {
          setError(
            '変更は保存しましたが、一覧を更新できませんでした。更新ボタンで再取得してください。',
          );
        }
      });
    }
    return updated;
  }

  function reprocess() {
    if (!selected) return;
    run(async () => {
      await request(`/api/v1/assets/${selected.asset_id}/renditions`, {
        method: 'POST',
        body: '{}',
      });
      setNotice('処理をリクエストしました');
    });
  }

  function deleteAsset() {
    if (
      !selected ||
      !confirm(
        selected.series_kind
          ? 'シリーズを解除しますか？ 元のファイルは残ります。'
          : 'このファイルを削除しますか？',
      )
    )
      return;
    run(async () => {
      await request(`/api/v1/assets/${selected.asset_id}`, {
        method: 'DELETE',
      });
      setSelected(null);
      snapshots.current.clear();
      loadedCollection.current = '';
      navigate(
        collectionURL(
          section,
          context.source?.asset_id === selected.asset_id
            ? {
                ...allFiles,
                favorites: context.favorites,
                groupIds: context.groupIds,
              }
            : context,
          page,
          kind,
        ),
        { replace: true },
      );
    });
  }

  const Viewer = selected?.series_kind ? SeriesAssetViewer : AssetViewer;

  return (
    <div className="shell">
      <AppHeader
        authenticated={Boolean(me)}
        onLogout={logout}
        section={section}
      >
        {me &&
          (section === 'library' || section === 'groups') &&
          !related &&
          (section !== 'groups' || context.groupIds?.length) && (
            <UploadControl
              uploadInput={uploadInput}
              busy={progress !== null}
              onUpload={upload}
            />
          )}
      </AppHeader>
      <main>
        {error && (
          <div className="error" role="alert">
            <span>{error}</span>
            <Button
              variant="ghost"
              type="button"
              className="quiet"
              aria-label="エラーを閉じる"
              onClick={() => setError('')}
            >
              ×
            </Button>
          </div>
        )}
        {!route.known ? (
          <section className="empty">
            <h1>ページが見つかりません</h1>
            <Link to="/library">ライブラリを開く</Link>
          </section>
        ) : authLoading ? (
          <div className="empty" role="status">
            読み込み中…
          </div>
        ) : !me ? (
          <LoginPanel development={dev} onDevLogin={devLogin} />
        ) : assetLoadFailed ? (
          <section className="empty" role="alert">
            <h1>ファイルを読み込めません</h1>
            <Button
              onClick={() =>
                navigate(location.pathname + location.search, {
                  replace: true,
                  state: location.state,
                })
              }
            >
              再試行
            </Button>
          </section>
        ) : assetMissing ? (
          <section className="empty" role="alert">
            <h1>ファイルが見つかりません</h1>
            <Link
              to={collectionURL(section, {
                ...allFiles,
                favorites: section === 'favorites',
                groupIds: context.groupIds,
              })}
            >
              一覧に戻る
            </Link>
          </section>
        ) : section === 'groups' && !route.context.groupIds?.length ? (
          <GroupsPage request={request} />
        ) : route.section === 'series' ? (
          <Suspense
            fallback={
              <div className="empty" role="status">
                読み込み中…
              </div>
            }
          >
            <SeriesPage key={location.pathname} request={request} />
          </Suspense>
        ) : section === 'tags' || section === 'characters' ? (
          <Suspense
            fallback={
              <div className="empty" role="status">
                読み込み中…
              </div>
            }
          >
            <TagsPage
              key={section}
              kind={section}
              onOpen={(name, groupIds) =>
                openMetadataFilter(
                  section === 'characters' ? 'character' : 'tag',
                  name,
                  groupIds,
                )
              }
            />
          </Suspense>
        ) : (
          <>
            {section === 'groups' && (
              <GroupHeading groupId={context.groupIds?.[0]} request={request} />
            )}
            {!related && (
              <h1 className="visually-hidden">
                {personal
                  ? 'おすすめ'
                  : section === 'favorites'
                    ? 'お気に入り'
                    : 'ライブラリ'}
              </h1>
            )}
            {uploadTasks.length > 0 && (
              <UploadProgress
                value={progress ?? 0}
                tasks={uploadTasks}
                busy={progress !== null}
                onRetry={(task) => void processUploads([task])}
                onCancel={cancelUploads}
              />
            )}
            <div className={`library ${selected ? 'has-selection' : ''}`}>
              <div className="collection">
                {related && context.source ? (
                  <RecommendationsHeader
                    source={context.source}
                    hashStatus={hashStatus}
                    onBack={backFromRecommendations}
                  />
                ) : personal ? null : (
                  <SearchForm
                    query={query}
                    mode={mode}
                    groupIds={selectedGroupIds}
                    allowEmptyGroups={section === 'favorites'}
                    searching={searching}
                    onQueryChange={setQuery}
                    onModeChange={setMode}
                    onGroupIdsChange={setSelectedGroupIds}
                    onSearch={search}
                  />
                )}
                {related || personal ? (
                  <div className="library-toolbar">
                    <label
                      htmlFor="recommendation-kind"
                      className="recommendation-kind"
                    >
                      種類{' '}
                      <NativeSelect
                        id="recommendation-kind"
                        aria-label={
                          personal ? 'おすすめの種類' : '関連コンテンツの種類'
                        }
                        value={kind}
                        onChange={(event) =>
                          changeKind(event.target.value as Kind)
                        }
                      >
                        {kinds.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.label}
                          </option>
                        ))}
                      </NativeSelect>
                    </label>
                    <Button variant="outline" onClick={refreshCollection}>
                      更新
                    </Button>
                  </div>
                ) : (
                  <LibraryToolbar
                    kind={kind}
                    view={view}
                    sort={isResult ? undefined : sortValue}
                    favorites={section === 'favorites'}
                    onKindChange={changeKind}
                    onViewChange={setView}
                    onSortChange={isResult ? undefined : changeSort}
                    onRefresh={refreshCollection}
                  />
                )}
                <fieldset className="rating-filter">
                  <legend>レーティング</legend>
                  {ratings.map((rating) => (
                    <label key={rating}>
                      <input
                        type="checkbox"
                        checked={
                          !context.ratings || context.ratings.includes(rating)
                        }
                        onChange={(event) => {
                          const selectedRatings = context.ratings ?? [
                            ...ratings,
                          ];
                          const nextRatings = event.target.checked
                            ? [...selectedRatings, rating]
                            : selectedRatings.filter(
                                (value) => value !== rating,
                              );
                          const next = { ...context, ratings: nextRatings };
                          goCollection(next, 1, kind);
                        }}
                      />
                      {ratingLabel(rating)}
                    </label>
                  ))}
                </fieldset>
                <fieldset className="rating-filter">
                  <legend>キャラクター属性</legend>
                  {characterPresences.map((hasCharacter) => (
                    <label key={String(hasCharacter)}>
                      <input
                        type="checkbox"
                        checked={
                          !context.hasCharacter ||
                          context.hasCharacter.includes(hasCharacter)
                        }
                        onChange={(event) => {
                          const selected = context.hasCharacter ?? [
                            ...characterPresences,
                          ];
                          const nextSelected = event.target.checked
                            ? [...selected, hasCharacter]
                            : selected.filter(
                                (value) => value !== hasCharacter,
                              );
                          const nextValues = characterPresences.filter(
                            (value) => nextSelected.includes(value),
                          );
                          const next = {
                            ...context,
                            hasCharacter:
                              nextValues.length === characterPresences.length
                                ? undefined
                                : nextValues,
                          };
                          goCollection(next, 1, kind);
                        }}
                      />
                      {characterPresenceLabel(hasCharacter)}
                    </label>
                  ))}
                </fieldset>
                <div className="result-heading" aria-live="polite">
                  <h2>
                    {context.character && characterIcon && (
                      <CharacterIcon
                        assetId={characterIcon}
                        name={context.character}
                      />
                    )}
                    {personal
                      ? 'おすすめ'
                      : context.source
                        ? related
                          ? 'おすすめ'
                          : `${context.mode === 'perceptual' ? '類似ファイル' : '完全一致ファイル'}：${context.source.filename}`
                        : context.character
                          ? `キャラクター：${context.character}`
                          : context.tag
                            ? `タグ：${context.tag}`
                            : context.query
                              ? `「${context.query}」の検索結果`
                              : kind === 'all'
                                ? section === 'favorites'
                                  ? 'お気に入り'
                                  : 'すべてのファイル'
                                : kinds.find((k) => k.id === kind)?.label}
                  </h2>
                  <span className="count">
                    {searching
                      ? '読み込み中…'
                      : `${resultCount} 件${kind !== 'all' && (isResult || total === null) ? ` / ${assets.length} 件` : ''}`}
                  </span>
                  {!related &&
                    (isResult || context.tag || context.character) && (
                      <Button
                        variant="link"
                        type="button"
                        className="text-button"
                        onClick={reset}
                      >
                        検索を解除
                      </Button>
                    )}
                </div>
                {(related || personal) && recommendationFailed ? (
                  <div className="empty" role="alert">
                    <p>
                      {personal
                        ? 'おすすめを取得できません。'
                        : '関連コンテンツを取得できません。'}
                    </p>
                    <Button
                      variant="outline"
                      onClick={() => run(() => refresh())}
                    >
                      再試行
                    </Button>
                  </div>
                ) : personal &&
                  !searching &&
                  context.recommendationStatus ===
                    'insufficient_information' ? (
                  <div className="empty" role="status">
                    <p>情報が足りません</p>
                    <Button
                      variant="outline"
                      onClick={() => {
                        navigate('/favorites');
                      }}
                    >
                      お気に入りを開く
                    </Button>
                  </div>
                ) : personal && !searching && visibleAssets.length === 0 ? (
                  <div className="empty">おすすめがありません</div>
                ) : related && !searching && visibleAssets.length === 0 ? (
                  <div className="empty">関連コンテンツがありません。</div>
                ) : (
                  <AssetList
                    favorites={section === 'favorites'}
                    favoriteBusy={favoriteBusy}
                    onFavorite={(asset) => {
                      void toggleFavorite(asset);
                    }}
                    onLibrary={() => {
                      navigate('/library');
                    }}
                    assets={pageAssets}
                    selectedId={selected?.asset_id}
                    view={related || personal ? 'detailed-grid' : view}
                    recommendations={
                      related || personal
                        ? (pageAssets as Recommendation[])
                        : undefined
                    }
                    kind={kind}
                    searching={searching}
                    isResult={isResult}
                    uploading={progress !== null}
                    currentPage={currentPage}
                    pageCount={pageCount}
                    resultCount={resultCount}
                    fileList={fileList}
                    onSelect={(asset) => {
                      goAsset(asset);
                    }}
                    onOpen={openViewer}
                    onReset={reset}
                    onUpload={() => uploadInput.current?.click()}
                    onPageChange={changePage}
                  />
                )}
              </div>
              {selected && (
                <AssetDetails
                  key={selected.asset_id}
                  groupEditor={
                    <AssetGroupsEditor
                      assetId={selected.asset_id}
                      series={Boolean(selected.series_kind)}
                      request={request}
                      onSaved={() => {
                        snapshots.current.clear();
                        loadedCollection.current = '';
                        void refresh(context, page, kind);
                      }}
                    />
                  }
                  selected={selected}
                  onFavorite={(asset) => {
                    void toggleFavorite(asset);
                  }}
                  favoriteBusy={favoriteBusy.has(selected.asset_id)}
                  renditions={renditions}
                  previewAsset={previewAsset ?? undefined}
                  seriesEditable={seriesEditable}
                  jobs={jobs}
                  notice={notice}
                  detailTitle={detailTitle}
                  onClose={closeDetail}
                  onOpen={() => openViewer(selected)}
                  onSaveMetadata={saveMetadata}
                  onSearchTag={(tag) => openMetadataFilter('tag', tag)}
                  onSearchCharacter={(character) =>
                    openMetadataFilter('character', character)
                  }
                  onCompare={compare}
                  onRecommend={openRecommendations}
                  showComparisons={!related}
                  onReprocess={reprocess}
                  onDelete={deleteAsset}
                />
              )}
            </div>
          </>
        )}
      </main>
      <footer className="app-footer">OCMS {__OCMS_VERSION__}</footer>
      {me && viewerOpen && selected && (
        <Viewer
          asset={selected}
          onFavorite={(asset) => {
            void toggleFavorite(asset);
          }}
          favoriteBusy={favoriteBusy.has(selected.asset_id)}
          navigationError={error}
          onMemberChange={(member: Asset) =>
            goAsset(
              {
                ...selected,
                matched_asset_id: member.asset_id,
                page_number: member.page_number,
                start_ms: member.start_ms,
                end_ms: member.end_ms,
              },
              true,
              true,
            )
          }
          hasPrevious={
            !viewerMoving &&
            !viewerLoading &&
            selectedIndex >= 0 &&
            (selectedIndex > 0 || currentPage > 1)
          }
          hasNext={
            !viewerMoving &&
            !viewerLoading &&
            (selectedIndex < pageAssets.length - 1 ||
              (selectedIndex >= 0 && currentPage < pageCount))
          }
          onNavigate={(direction) => {
            void moveViewer(direction);
          }}
          onClose={() => closeAsset(true)}
        />
      )}
    </div>
  );
}

function GroupHeading({
  groupId,
  request,
}: {
  groupId?: string;
  request: (path: string) => Promise<unknown>;
}) {
  const api = useRef(request);
  api.current = request;
  const [name, setName] = useState(groupId ?? '');
  useEffect(() => {
    let active = true;
    void api
      .current('/api/v1/groups')
      .then((result) => {
        const group = (
          result as { groups: { group_id: string; name: string }[] }
        ).groups.find((item) => item.group_id === groupId);
        if (active) setName(group?.name ?? 'グループが見つかりません');
      })
      .catch(() => {
        if (active) setName('グループ');
      });
    return () => {
      active = false;
    };
  }, [groupId]);
  return (
    <div className="group-heading">
      <h1>{name}</h1>
      <Link to="/groups">グループ一覧</Link>
    </div>
  );
}
