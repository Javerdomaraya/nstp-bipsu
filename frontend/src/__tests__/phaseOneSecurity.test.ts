import { readFile } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchStudentReport } from '../services/studentLearning';
import { batchUpsert } from '../services/api';

const source = (path: string) => readFile(new URL(path, import.meta.url), 'utf8');

describe('phase one security boundaries', () => {
  it('never restores an identity from browser development storage', async () => {
    const app = await source('../App.tsx');
    expect(app).not.toContain('nstp-dev-session');
    expect(app).toContain('fetchVerifiedSession()');
  });
  it('clears query and snapshot caches at session boundaries', async () => {
    const app = await source('../App.tsx');
    expect(app).toContain('clearSessionData(queryClient)');
    const expired = app.slice(app.indexOf('const handleAuthExpired'), app.indexOf("window.addEventListener('auth:expired'"));
    expect(expired).toContain('clearSessionData(queryClient)');
  });
  it('does not guess a student from a roster or fabricate report scores', async () => {
    const report = await source('../pages/ReportsPage.tsx');
    expect(report).not.toContain('containsName');
    expect(report).not.toContain('students.slice(0, 1)');
    expect(report).not.toContain('Math.max(70, Math.min(98, student.progress))');
    expect(report).toContain('<StudentReports');
  });
  it('does not expose database account metadata through an API diagnostic', async () => {
    const router = await source('../../../backend/src/routes/index.js');
    expect(router).not.toContain('/db-test');
  });
  it('student overview uses scoped learning data and actual completion flags', async () => {
    const dashboard = await source('../features/dashboard/pages/RoleDashboardHome.tsx');
    expect(dashboard).toContain('fetchStudentReport(user.id)');
    expect(dashboard).toContain('useStudents({ enabled: isAdmin })');
    expect(dashboard).toContain('usePendingRegistrations({ enabled: isAdmin })');
    expect(dashboard).not.toContain('index < 2');
    expect(dashboard).not.toContain('May 24, 2026');
  });
});

describe('student report data isolation', () => {
  afterEach(() => vi.unstubAllGlobals());
  function mockReport(profileId: string) {
    const replies: Record<string, unknown> = {
      '/nstp/students/me': { success: true, data: { id: profileId, name: 'Student One', studentProfile: { studentNumber: 'S-1' } } },
      '/nstp/students/me/modules': [{ id: 'm1', hours: 3 }, { id: 'm2', hours: 4 }],
      '/nstp/students/me/assessments': [{ id: 'q1', title: 'Actual quiz' }],
      '/nstp/students/me/grades': { success: true, data: [{ id: 'g1', isReleased: false }, { id: 'g2', isReleased: true }] },
      '/nstp/students/me/progress': { success: true, data: { progress: [{ moduleId: 'm1', completedAt: '2026-01-01' }], attempts: [{ quizId: 'q1', score: 0, passed: false, submittedAt: '2026-01-01' }] } },
    };
    const fetchMock = vi.fn(async (url: string) => {
      const path = Object.keys(replies).find(key => url.endsWith(key));
      if (!path) throw new Error('Unexpected unscoped request');
      return new Response(JSON.stringify(replies[path]), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }
  it('rejects a server profile belonging to another account', async () => {
    mockReport('different-account');
    await expect(fetchStudentReport('my-account')).rejects.toThrow('Verified student report is unavailable');
  });
  it('uses actual completions, released grades, and zero scores without guessing', async () => {
    const fetchMock = mockReport('my-account');
    const report = await fetchStudentReport('my-account');
    expect(report).toMatchObject({ completed: 1, total: 2, hours: 3, component: 'Unassigned', grades: [{ id: 'g2' }], attempts: [{ score: 0, title: 'Actual quiz', passed: false }] });
    expect(report).toMatchObject({ commonHours: 3, completedIds: ['m1'], modules: [{ id: 'm1' }, { id: 'm2' }], assessments: [{ id: 'q1' }] });
    expect(fetchMock.mock.calls).toHaveLength(5);
    expect(fetchMock.mock.calls.every(([url]) => url.includes('/nstp/students/me'))).toBe(true);
  });
});

describe('server-confirmed batch writes', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('rejects partial imports with the actual saved and failed counts', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: false, upserted: 1, failed: 2 }), { status: 207 })));
    await expect(batchUpsert('students', [{ id: '1' }, { id: '2' }, { id: '3' }])).rejects.toThrow(/1 saved, 2 failed/);
  });
  it('accepts a confirmed complete batch', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true, data: { upserted: 2 } }), { status: 200 })));
    await expect(batchUpsert('students', [{ id: '1' }, { id: '2' }])).resolves.toEqual({ upserted: 2 });
  });
  it('rejects a success envelope with an unexpected saved count', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true, data: { upserted: 1 } }), { status: 200 })));
    await expect(batchUpsert('students', [{ id: '1' }, { id: '2' }])).rejects.toThrow(/could not confirm/i);
  });
});
