import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest, clearApiCache, isAbortError } from './api';

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  clearApiCache();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('apiRequest', () => {
  it('maps authentication failures to a readable error with status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(response({ error: 'AUTH_REQUIRED' }, 401))),
    );
    await expect(apiRequest('/api/v1/me')).rejects.toMatchObject({
      status: 401,
      code: 'AUTH_REQUIRED',
      message:
        '認証の有効期限が切れました。再読み込みしてログインしてください。',
    });
  });

  it('coalesces concurrent group reads and clears the cache on mutation', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        calls++;
        return Promise.resolve(response({ groups: [] }));
      }),
    );
    await Promise.all([
      apiRequest('/api/v1/groups', undefined, 'csrf'),
      apiRequest('/api/v1/groups', undefined, 'csrf'),
    ]);
    expect(calls).toBe(1);
    await apiRequest('/api/v1/groups', undefined, 'csrf');
    expect(calls).toBe(1);
    await apiRequest('/api/v1/groups', { method: 'POST' }, 'csrf');
    expect(calls).toBe(2);
    await apiRequest('/api/v1/groups', undefined, 'csrf');
    expect(calls).toBe(3);
  });

  it('does not reuse cached responses for a different session', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        calls++;
        return Promise.resolve(response({ groups: [] }));
      }),
    );
    await apiRequest('/api/v1/groups', undefined, 'csrf-a');
    await apiRequest('/api/v1/groups', undefined, 'csrf-b');
    expect(calls).toBe(2);
  });

  it('recognizes AbortError and sends headers without overwriting caller values', async () => {
    const fetch = vi.fn((_input: string, _init?: RequestInit) =>
      Promise.resolve(response({ ok: true })),
    );
    vi.stubGlobal('fetch', fetch);
    await apiRequest(
      '/api/v1/search',
      {
        method: 'POST',
        headers: { 'X-CSRF-Token': 'override', 'Content-Type': 'text/plain' },
        body: '{}',
      },
      'csrf',
    );
    const init = fetch.mock.calls[0]?.[1] as RequestInit;
    expect((init.headers as Record<string, string>)['X-CSRF-Token']).toBe(
      'override',
    );
    expect((init.headers as Record<string, string>)['Content-Type']).toBe(
      'text/plain',
    );
    expect(isAbortError(new DOMException('cancelled', 'AbortError'))).toBe(
      true,
    );
    expect(isAbortError(new Error('cancelled'))).toBe(false);
  });
});
