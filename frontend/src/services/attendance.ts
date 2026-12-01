import type { NstpAttendanceRecord, NstpAttendanceSession, NstpStudent } from '../data/nstpData';
import { apiGet, apiPost } from './apiClient';
import { fetchInstructorClasses } from './grades';
import { toCoordinatorStudent } from './coordinator';

type Envelope<T> = { success: boolean; data: T };

function verified<T>(response: Envelope<T>): T {
  if (!response?.success || response.data == null) throw new Error('The server did not confirm attendance data.');
  return response.data;
}

export async function fetchMyAttendance() {
  const response = await apiGet<Envelope<NstpAttendanceRecord[]> & { meta?: { sessions: NstpAttendanceSession[] } }>('/nstp/students/me/attendance');
  const records = verified(response);
  if (!Array.isArray(records) || !Array.isArray(response.meta?.sessions)) throw new Error('Attendance records could not be verified.');
  return { records, sessions: response.meta.sessions };
}

export async function fetchAssignedStudents(): Promise<NstpStudent[]> {
  const classes = await fetchInstructorClasses();
  if (!Array.isArray(classes)) throw new Error('Assigned classes could not be verified.');
  const rosters = await Promise.all(classes.map(async item => {
    const response = await apiGet<Envelope<Parameters<typeof toCoordinatorStudent>[0][]> & { meta?: { publishedModuleCount: number } }>(`/nstp/instructors/classes/${encodeURIComponent(item.id)}/students`);
    const count = response.meta?.publishedModuleCount;
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) throw new Error('Assigned class module count could not be verified.');
    return verified(response).map(record => toCoordinatorStudent(record, count));
  }));
  return [...new Map(rosters.flat().map(student => [student.id, student])).values()];
}

export async function fetchInstructorAttendance() {
  const [sessions, records] = await Promise.all([
    apiGet<Envelope<NstpAttendanceSession[]>>('/nstp/instructors/attendance-sessions'),
    apiGet<Envelope<NstpAttendanceRecord[]>>('/nstp/instructors/attendance-records'),
  ]);
  return { sessions: verified(sessions), records: verified(records) };
}

export async function saveInstructorAttendanceSession(payload: Pick<NstpAttendanceSession, 'id' | 'date' | 'title'>) {
  return verified(await apiPost<Envelope<NstpAttendanceSession>>('/nstp/instructors/attendance-sessions', payload));
}

export async function saveInstructorAttendanceRecord(payload: Pick<NstpAttendanceRecord, 'id' | 'studentId' | 'sessionId' | 'status'>) {
  return verified(await apiPost<Envelope<NstpAttendanceRecord>>('/nstp/instructors/attendance-records', payload));
}
