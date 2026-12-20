export type Request = (path: string, init?: RequestInit) => Promise<unknown>;

export type ApiError = Error & { status?: number; code?: string };

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException
    ? error.name === 'AbortError'
    : (error as { name?: string } | null)?.name === 'AbortError';
}

const groupCache = new Map<
  string,
  { expires: number; inflight: Promise<unknown> }
>();

export function clearApiCache() {
  groupCache.clear();
}

function friendlyMessage(path: string, status: number, code?: string): string {
  if (code === 'AUTH_REQUIRED' || status === 401) {
    return '認証の有効期限が切れました。再読み込みしてログインしてください。';
  }
  if (code === 'CSRF_INVALID') {
    return 'セッションの有効期限が切れました。再読み込みしてください。';
  }
  if (
    code === 'RECOMMENDATION_SESSION_EXPIRED' ||
    code === 'RECOMMENDATION_SESSION_STALE'
  ) {
    return 'おすすめの情報が更新されました。更新ボタンで取得し直してください。';
  }
  if (path.startsWith('/api/v1/recommendations')) {
    return 'おすすめを取得できませんでした。時間をおいて再試行してください。';
  }
  return code ?? `HTTP ${status}`;
}

function fetchRequest(path: string, init: RequestInit, csrf: string) {
  return fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrf,
      ...init.headers,
    },
  }).then(async (res) => {
    if (!res.ok) {
      const code = (await res.json().catch(() => ({}))).error as
        | string
        | undefined;
      throw Object.assign(new Error(friendlyMessage(path, res.status, code)), {
        status: res.status,
        code,
      });
    }
    return res.status === 204 ? null : res.json();
  });
}

export function apiRequest<T = unknown>(
  path: string,
  init: RequestInit = {},
  csrf = '',
): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const pathOnly = path.split('?')[0];
  const mutatesGroups =
    method !== 'GET' &&
    (pathOnly === '/api/v1/groups' || pathOnly.startsWith('/api/v1/groups/'));
  if (mutatesGroups) clearApiCache();
  const cacheable =
    method === 'GET' &&
    !init.signal &&
    (pathOnly === '/api/v1/groups' || pathOnly.startsWith('/api/v1/groups/'));
  if (!cacheable) {
    const request = fetchRequest(path, init, csrf) as Promise<T>;
    if (!mutatesGroups) return request;
    return request.finally(() => clearApiCache());
  }
  const key = `${csrf}:${path}`;
  const now = Date.now();
  const hit = groupCache.get(key);
  if (hit && hit.expires > now) return hit.inflight as Promise<T>;
  const request = fetchRequest(path, init, csrf);
  const entry = { expires: now + 2000, inflight: request };
  groupCache.set(key, entry);
  request.catch(() => {
    if (groupCache.get(key) === entry) groupCache.delete(key);
  });
  return request as Promise<T>;
}
