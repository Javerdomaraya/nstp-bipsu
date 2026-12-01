import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchMyAttendance, fetchAssignedStudents, fetchInstructorAttendance } from '../services/attendance';

describe('attendance authority', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('uses the student self endpoint and its verified session metadata', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true, data: [{ id: 'r1', sessionId: 's1', status: 'present' }], meta: { sessions: [{ id: 's1', title: 'Session' }] } })));
    vi.stubGlobal('fetch', fetchMock);
    const result = await fetchMyAttendance();
    expect(result.records).toHaveLength(1);
    expect(result.sessions[0].id).toBe('s1');
    expect(fetchMock.mock.calls[0][0]).toContain('/nstp/students/me/attendance');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('loads only assigned class rosters and retains students without a municipality', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/nstp/instructors/classes')) return new Response(JSON.stringify({ success: true, data: [{ id: 'assigned' }] }));
      expect(url).toContain('/nstp/instructors/classes/assigned/students');
      return new Response(JSON.stringify({ success: true, data: [{ id: 'profile', studentNumber: 'ID-1', user: { id: 'user', name: 'Student' }, component: { name: 'CWTS' }, _count: { moduleProgress: 1, submissions: 1 } }], meta: { publishedModuleCount: 2 } }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const result = await fetchAssignedStudents();
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ studentId: 'ID-1', id: 'user', name: 'Student', progress: 50 });
  });
  it('reads the instructor attendance API envelope rather than interpreting it as an empty array', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify({ success: true, data: url.endsWith('attendance-sessions') ? [{ id: 'session' }] : [{ id: 'record' }] }))));
    const result = await fetchInstructorAttendance();
    expect(result.sessions).toEqual([{ id: 'session' }]);
    expect(result.records).toEqual([{ id: 'record' }]);
  });
});
