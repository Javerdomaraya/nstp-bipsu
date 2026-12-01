import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchAllSemesterGrades, fetchAdminGrades, fetchCoordinatorGrades } from '../services/grades';

describe('complete staff grade reports', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('returns 101 records for each semester without mixing scopes', async () => {
    const fetchMock = vi.fn(async (input: string) => {
      const url = new URL(input, 'http://localhost');
      expect(url.pathname).toContain('/nstp/coordinators/grades');
      const page = Number(url.searchParams.get('page'));
      const semester = url.searchParams.get('semester');
      const count = page === 1 ? 100 : 1;
      return new Response(JSON.stringify({ success: true, data: Array.from({ length: count }, (_, i) => ({ id: semester + '-' + ((page - 1) * 100 + i) })), meta: { page, pageSize: 100, total: 101, totalPages: 2 } }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const rows = await fetchAllSemesterGrades(fetchCoordinatorGrades, '2026-2027');
    expect(rows).toHaveLength(202);
    expect(new Set(rows.map(row => row.id)).size).toBe(202);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
  it('rejects incomplete or inconsistent pages rather than returning partial grades', async () => {
    const fetchMock = vi.fn(async (input: string) => {
      const url = new URL(input, 'http://localhost');
      expect(url.pathname).toContain('/nstp/admin/grades');
      return new Response(JSON.stringify({ success: true, data: [{ id: url.searchParams.get('semester') + '-1' }], meta: { page: Number(url.searchParams.get('page')), pageSize: 100, total: 101, totalPages: 2 } }));
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchAllSemesterGrades(fetchAdminGrades, '2026-2027')).rejects.toThrow(/changed|incomplete/i);
  });
});
