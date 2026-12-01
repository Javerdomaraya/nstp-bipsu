import { apiGet, apiPost, apiPut, apiPatch, apiDel } from './apiClient';
import { modulePayload } from './modules';
import type { NstpAccount, NstpStudent, NstpModule, NstpAssessment, NstpGradeRecord, NstpTrainingGroup, NstpAttendanceRecord, NstpAttendanceSession, QualifyingExamResult, ComponentApplicationState, PendingStudentRegistration } from '../data/nstpData';

type AuditLogEntry = { id: string; actor: string; action: string; detail?: string; at: string };

const BASE = '/nstp/admin';

export async function fetchAccounts() {
  return apiGet<NstpAccount[]>(`${BASE}/accounts`);
}

export async function upsertAccount(payload: NstpAccount) {
  return apiPost<NstpAccount>(`${BASE}/accounts`, payload);
}

export async function deleteAccount(id: string) {
  return apiDel<{ deleted: string }>(`${BASE}/accounts/${id}`);
}

export async function fetchStudents() {
  return apiGet<NstpStudent[]>(`${BASE}/students`);
}

export async function upsertStudent(payload: NstpStudent) {
  return apiPost<NstpStudent>(`${BASE}/students`, payload);
}

export async function deleteStudent(id: string) {
  return apiDel<{ deleted: string }>(`${BASE}/students/${id}`);
}

export async function patchStudent(id: string, patch: Partial<NstpStudent>) {
  return apiPatch<NstpStudent>(`${BASE}/students/${encodeURIComponent(id)}`, patch);
}

export async function fetchModules() {
  return apiGet<NstpModule[]>(`${BASE}/modules`);
}

export async function upsertModule(payload: NstpModule) {
  const response = await apiPatch<{ success: boolean; data: NstpModule }>(`${BASE}/modules/${encodeURIComponent(payload.id)}`, modulePayload(payload));
  return response.data;
}

export async function deleteModule(id: string) {
  const response = await apiDel<{ success: boolean; data: { id: string; archived: boolean } }>(`${BASE}/modules/${encodeURIComponent(id)}`);
  return response.data;
}

export async function fetchAssessments() {
  return apiGet<NstpAssessment[]>(`${BASE}/assessments`);
}

export async function upsertAssessment(payload: NstpAssessment) {
  return apiPost<NstpAssessment>(`${BASE}/assessments`, payload);
}

export async function deleteAssessment(id: string) {
  return apiDel<{ deleted: string }>(`${BASE}/assessments/${id}`);
}

export async function fetchGrades() {
  return apiGet<NstpGradeRecord[]>(`${BASE}/grades`);
}

export async function upsertGrade(payload: NstpGradeRecord) {
  return apiPost<NstpGradeRecord>(`${BASE}/grades`, payload);
}

export async function deleteGrade(gradeId: string) {
  return apiDel<{ deleted: string }>(`${BASE}/grades/${gradeId}`);
}

export async function fetchTrainingGroups() {
  return apiGet<NstpTrainingGroup[]>(`${BASE}/training-groups`);
}

export async function upsertTrainingGroup(payload: NstpTrainingGroup) {
  return apiPost<NstpTrainingGroup>(`${BASE}/training-groups`, payload);
}

export async function deleteTrainingGroup(id: string) {
  return apiDel<{ deleted: string }>(`${BASE}/training-groups/${id}`);
}

export async function fetchAttendanceRecords() {
  return apiGet<NstpAttendanceRecord[]>(`${BASE}/attendance-records`);
}

export async function upsertAttendanceRecord(payload: NstpAttendanceRecord) {
  return apiPost<NstpAttendanceRecord>(`${BASE}/attendance-records`, payload);
}

export async function fetchAttendanceSessions() {
  return apiGet<NstpAttendanceSession[]>(`${BASE}/attendance-sessions`);
}

export async function upsertAttendanceSession(payload: NstpAttendanceSession) {
  return apiPost<NstpAttendanceSession>(`${BASE}/attendance-sessions`, payload);
}

export async function fetchQualifyingResults() {
  return apiGet<QualifyingExamResult[]>(`${BASE}/qualifying-results`);
}

export async function fetchAdminQualifyingAttempts(userId?: string) {
  const query = userId ? `?userId=${encodeURIComponent(userId)}` : '';
  return apiGet<{ success: boolean; data: any[] }>(`${BASE}/qualifying-exam/attempts${query}`);
}

export async function voidAdminQualifyingExamAttempt(attemptId: string, payload: { reason: string; unplace?: boolean }) {
  return apiPost<{ success: boolean; data: any; message?: string }>(`${BASE}/qualifying-exam/attempts/${attemptId}/void`, payload);
}

export async function fetchMyQualifyingResults() {
  return apiGet<any[]>('/nstp/students/me/qualifying-results');
}

export async function upsertQualifyingResult(payload: QualifyingExamResult) {
  return apiPost<QualifyingExamResult>(`${BASE}/qualifying-results`, payload);
}

export type ComponentCapacityInfo = {
  canonical: string;
  displayName: string;
  limit: number;
  placed: number;
  remaining: number;
  percentFilled: number;
  status: 'open' | 'filling-fast' | 'waitlist-only';
};

export type ComponentCapacityResponse = {
  schoolYear: string;
  semester: string;
  applicationClosed: boolean;
  capacities: Record<string, ComponentCapacityInfo>;
};

export async function fetchComponentCapacities() {
  return apiGet<{ success: boolean; data: ComponentCapacityResponse } | null>(
    `${BASE}/components/capacity`
  );
}

export async function fetchComponentState() {
  return apiGet<ComponentApplicationState[]>(`${BASE}/component-state`);
}

export async function upsertComponentState(payload: ComponentApplicationState) {
  return apiPost<ComponentApplicationState>(`${BASE}/component-state`, payload);
}

export async function fetchPendingRegistrations() {
  return apiGet<PendingStudentRegistration[]>(`${BASE}/pending-registrations`);
}

export async function upsertPendingRegistration(payload: PendingStudentRegistration) {
  return apiPost<PendingStudentRegistration>(`${BASE}/pending-registrations`, payload);
}

export async function deletePendingRegistration(id: string) {
  return apiDel<{ deleted: string }>(`${BASE}/pending-registrations/${id}`);
}

export async function fetchCurrentUser() {
  return apiGet<{ success: boolean; data: Record<string, any> } | null>('/auth/me');
}

export async function logoutCurrentUser() {
  return apiPost<null>('/auth/logout', {});
}

export async function updateCurrentUser(payload: Record<string, any>) {
  return apiPut<{ success: boolean; data: Record<string, any> } | null>('/auth/me', payload);
}

export async function fetchAuditLog() {
  return apiGet<AuditLogEntry[]>(`${BASE}/audit-log`);
}

export async function upsertAuditLogEntry(payload: AuditLogEntry) {
  return apiPost<AuditLogEntry>(`${BASE}/audit-log`, payload);
}

export async function batchUpsert<T>(collection: string, records: T[]) {
  const result = await apiPost<{ success: boolean; data?: { upserted: number }; upserted?: number; failed?: number }>(`${BASE}/${collection}/batch`, records);
  if (result?.success === false && Number.isInteger(result.upserted) && Number.isInteger(result.failed)) {
    throw new Error(`Batch incomplete: ${result.upserted} saved, ${result.failed} failed. Review the refreshed records before retrying.`);
  }
  if (result?.success !== true || result.data?.upserted !== records.length) {
    throw new Error('The server could not confirm the complete batch. Review current records before retrying.');
  }
  return result.data;
}

// --- Address API ---

export type Province = { code: string; name: string };
export type Municipality = { code: string; name: string; provinceCode: string };
export type Barangay = { code: string; name: string; municipalityCode: string };

export async function fetchProvinces() {
  return apiGet<{ success: boolean; data: Province[] }>('/address/provinces');
}

export async function fetchMunicipalities(provinceCode: string) {
  return apiGet<{ success: boolean; data: Municipality[] }>(`/address/municipalities?provinceCode=${encodeURIComponent(provinceCode)}`);
}

export async function searchBarangays(municipalityCode: string, query: string) {
  const params = new URLSearchParams({ municipalityCode });
  if (query) params.set('q', query);
  return apiGet<{ success: boolean; data: Barangay[] }>(`/address/barangays/search?${params.toString()}`);
}

// --- Announcements API ---

export type Announcement = {
  id: string;
  title: string;
  message: string;
  audience: 'all' | 'student' | 'facilitator' | 'coordinator' | 'admin';
  priority: 'normal' | 'high';
  createdBy: string;
  createdById?: string;
  createdAt: string;
  updatedAt?: string;
};

export async function fetchAnnouncements() {
  return apiGet<Announcement[]>('/nstp/announcements');
}

export async function createAnnouncement(payload: { title: string; message: string; audience: string; priority: string }) {
  return apiPost<Announcement>('/nstp/announcements', payload);
}

export async function deleteAnnouncement(id: string) {
  return apiDel<{ id: string; deleted: boolean }>(`/nstp/announcements/${encodeURIComponent(id)}`);
}
