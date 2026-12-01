import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiGet, apiPost } from '../services/apiClient';

describe('cookie-based API client', () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

  it('honors Retry-After on safe reads', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('{}', { status: 429, headers: { 'Retry-After': '3' } }))
      .mockResolvedValueOnce(new Response('{"ok":true}'));
    vi.stubGlobal('fetch', fetchMock);
    const request = apiGet('/nstp/components/capacity');
    await vi.advanceTimersByTimeAsync(2999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(request).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('never automatically retries a throttled write', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 429, headers: { 'Retry-After': '3' } }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(apiPost('/nstp/admin/grades', {})).rejects.toMatchObject({ status: 429 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns a throttled response rather than retrying before a long Retry-After', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 429, headers: { 'Retry-After': '60' } }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(apiGet('/nstp/components/capacity')).rejects.toMatchObject({ status: 429, retryAfterSeconds: 60 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('sends credentials and does not build an Authorization header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await apiGet('/auth/me');

    const [, init] = fetchMock.mock.calls[0];
    expect(init.credentials).toBe('include');
    expect(init.headers.Authorization).toBeUndefined();
  });

  it('treats non-2xx responses as typed failures instead of fallback success data', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'Conflict' }), { status: 409 })));
    await expect(apiPost('/nstp/admin/grades', { id: 'grade-1' })).rejects.toMatchObject({
      name: 'ApiRequestError', status: 409, retryable: false,
    });
  });
});
