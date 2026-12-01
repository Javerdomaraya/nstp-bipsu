import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { loadModules, replaceModulesSnapshot, type NstpModule } from '../data/nstpData';
import { clearSessionData, fetchVerifiedSession } from '../services/sessionIsolation';

function storage(initial: Record<string, string>) {
  return {
    ...initial,
    removeItem(key: string) { delete this[key as keyof typeof this]; },
  };
}

describe('shared-device session isolation', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('clears legacy ticket data, old identities and both live caches but preserves theme', () => {
    vi.stubGlobal('window', { dispatchEvent: vi.fn() });
    vi.stubGlobal('CustomEvent', class {});
    const local = storage({ 'nstp-support-tickets': 'private ticket', 'nstp-student-roster': 'private roster', 'nstp-student-filter-presets': 'private search', 'nstp-theme': 'dark' });
    const session = storage({ 'nstp-dev-session': 'old account', 'unrelated': 'keep' });
    vi.stubGlobal('localStorage', local);
    vi.stubGlobal('sessionStorage', session);
    const queryClient = new QueryClient();
    queryClient.setQueryData(['students'], [{ id: 'private-student' }]);
    replaceModulesSnapshot([{ id: 'private-module' } as NstpModule]);
    expect(loadModules()).toHaveLength(1);
    clearSessionData(queryClient);
    expect(local).not.toHaveProperty('nstp-support-tickets');
    expect(local).not.toHaveProperty('nstp-student-roster');
    expect(local).not.toHaveProperty('nstp-student-filter-presets');
    expect(local).toHaveProperty('nstp-theme', 'dark');
    expect(session).not.toHaveProperty('nstp-dev-session');
    expect(session).toHaveProperty('unrelated', 'keep');
    expect(queryClient.getQueryData(['students'])).toBeUndefined();
    expect(loadModules()).toEqual([]);
  });
  it('does not restore a cached identity when the server rejects the session', async () => {
    vi.stubGlobal('sessionStorage', storage({ 'nstp-dev-session': '{"id":"old-admin","role":"admin"}' }));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), { status: 401 })));
    await expect(fetchVerifiedSession()).rejects.toMatchObject({ status: 401 });
  });
});
