import { apiGet } from './apiClient';
import type { SemesterGrade } from './grades';
import { fetchManagedModules } from './modules';
import { fetchStudentAssessments } from './assessments';

type Progress = {
  progress: { moduleId: string; completedAt: string | null }[];
  attempts: { quizId: string | null; score: number | null; submittedAt: string; passed: boolean }[];
};

export async function fetchStudentReport(userId: string) {
  const [profile, modules, assessments, grades, progress] = await Promise.all([
    apiGet<{ success: boolean; data: { id: string; name: string; studentProfile: { studentNumber: string } | null; component?: string } }>('/nstp/students/me'),
    fetchManagedModules('student'),
    fetchStudentAssessments(),
    apiGet<{ success: boolean; data: SemesterGrade[] }>('/nstp/students/me/grades'),
    apiGet<{ success: boolean; data: Progress }>('/nstp/students/me/progress'),
  ]);
  if (!profile.success || profile.data?.id !== userId || !profile.data.studentProfile || !grades.success || !progress.success) {
    throw new Error('Verified student report is unavailable.');
  }
  const completedIds = new Set(progress.data.progress.filter(row => row.completedAt).map(row => row.moduleId));
  const completed = modules.filter(module => completedIds.has(module.id));
  const assessmentNames = new Map(assessments.map(row => [row.id, row.title]));
  const attempts = progress.data.attempts.map(row => ({ ...row, title: row.quizId ? assessmentNames.get(row.quizId) || 'Previous assessment' : 'Previous assessment' }));
  return {
    name: profile.data.name, studentNumber: profile.data.studentProfile.studentNumber,
    component: profile.data.component || 'Unassigned',
    completed: completed.length, total: modules.length,
    modules, assessments, completedIds: completed.map(module => module.id),
    commonHours: completed.filter(module => !module.component || module.component === 'Common').reduce((sum, row) => sum + Number(row.hours || 0), 0),
    hours: completed.reduce((sum, row) => sum + Number(row.hours || 0), 0),
    grades: grades.data.filter(row => row.isReleased), attempts,
  };
}
