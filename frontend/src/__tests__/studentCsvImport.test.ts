import { afterEach, describe, expect, it, vi } from 'vitest';
import { importStudentCsv } from '../features/admin/services/studentCsvImport';

const csv = (component: string) => new File([
  'name,email,component,progress,assessments,status\n' +
  'Student One,one@example.test,CWTS,75,1,active\n' +
  `Student Two,two@example.test,${component},0,0,pending`,
], 'students.csv', { type: 'text/csv' });

describe('admin student CSV persistence', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('does not send any rows if a component is invalid', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const result = await importStudentCsv(csv('invalid'));
    expect(result.errors).toHaveLength(1);
    expect(result.imported).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('writes validated rows to the admin endpoint and confirms their count', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true, data: { upserted: 2 } })));
    vi.stubGlobal('fetch', fetchMock);
    await expect(importStudentCsv(csv('LTS'))).resolves.toEqual({ errors: [], imported: 2 });
    const [path, request] = fetchMock.mock.calls[0];
    expect(path).toContain('/nstp/admin/students/batch');
    expect(JSON.parse(request.body)).toMatchObject([{ component: 'CWTS' }, { component: 'LTS' }]);
  });
  it('does not report success after partial server writes', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: false, upserted: 1, failed: 1 }), { status: 207 })));
    await expect(importStudentCsv(csv('LTS'))).rejects.toThrow(/1 saved, 1 failed/);
  });
});
