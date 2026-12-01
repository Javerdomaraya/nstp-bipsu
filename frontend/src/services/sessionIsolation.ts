import type { QueryClient } from '@tanstack/react-query';
import { clearSessionSnapshots } from '../data/nstpData';
import { fetchCurrentUser } from './api';
import { normalizeAuthenticatedUser } from './authUser';

const SENSITIVE_STORAGE_KEYS = new Set([
  'nstpUser', 'nstp-accounts', 'nstp-pending-student-registrations', 'nstp-grade-records',
  'nstp-attendance-records', 'nstp-attendance-sessions', 'nstp-student-roster',
  'nstp-assessment-library', 'nstp-module-library', 'nstp-training-groups',
  'qualifyingExamResults', 'nstp-component-application-state', 'nstp-admin-audit-log', 'nstp-pending-sync', 'nstp-support-tickets', 'nstp-student-filter-presets',
]);

export function clearSessionData(queryClient: QueryClient) {
  clearSessionSnapshots();
  queryClient.clear();
  for (const store of [localStorage, sessionStorage]) {
    for (const key of Object.keys(store)) {
      if (SENSITIVE_STORAGE_KEYS.has(key) || key === 'nstp-dev-session' || /^(progress-|assessments-|assessments-history-|examResult-|general-education-)/.test(key)) {
        store.removeItem(key);
      }
    }
  }
  if (typeof navigator !== 'undefined') navigator.serviceWorker?.controller?.postMessage({ type: 'CLEAR_SENSITIVE_CACHES' });
}

export async function fetchVerifiedSession() {
  const response = await fetchCurrentUser();
  return response?.success ? normalizeAuthenticatedUser(response.data) : null;
}
