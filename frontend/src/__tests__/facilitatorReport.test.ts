import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchFacilitatorReport } from '../features/reports/pages/FacilitatorReports';

const assigned = { id: 'class-1', code: 'C1', name: 'Assigned class', schoolYear: '2026-2027', semester: 'FIRST', componentId: 'cwts' };
describe('facilitator reports', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('refuses a class that is not in the server-assigned class list', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true, data: [assigned] })));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchFacilitatorReport('other-class')).rejects.toThrow(/assigned/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('fetches every page of the assigned roster without using admin endpoints', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/nstp/instructors/classes')) return new Response(JSON.stringify({ success: true, data: [assigned] }));
      expect(url).toContain('/nstp/instructors/classes/class-1/grade-roster?');
      const page = Number(new URL(url, 'http://localhost').searchParams.get('page'));
      return new Response(JSON.stringify({ success: true, data: [{ student: { id: 's' + page, studentNumber: 'N' + page, user: { name: 'Same Name', email: 'student@example.test' } }, grade: null }], meta: { page, pageSize: 100, total: 2, totalPages: 2 } }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const result = await fetchFacilitatorReport('class-1');
    expect(result.roster.map(row => row.student.id)).toEqual(['s1', 's2']);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
