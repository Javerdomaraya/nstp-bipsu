import { useEffect, useMemo, useState } from 'react';
import { Activity, BookOpen, CheckCircle2, ClipboardCheck, Clock3, FileDown, FileSpreadsheet, Filter, Gauge, Layers, Loader2, ShieldAlert, TrendingUp } from 'lucide-react';
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip,
  BarChart,
  Bar,
  CartesianGrid,
  XAxis,
  YAxis,
  LineChart,
  Line,
  Legend,
} from 'recharts';
import { NstpAccount, NstpAssessment, NstpModule, NstpStudent, NstpTrainingGroup, UNASSIGNED_COMPONENT_LABEL } from '../data/nstpData';
import { useStudents, useModules, useAssessments, useAccounts, useTrainingGroups } from '../hooks/index';
import { createXlsxWorkbook } from '../utils/xlsxExport';
import StudentReports from '../features/reports/pages/StudentReports';
import FacilitatorReports from '../features/reports/pages/FacilitatorReports';
import { fetchAdminGrades, fetchCoordinatorGrades, fetchAllSemesterGrades, type SemesterGrade } from '../services/grades';
import { fetchCoordinatorStudents, fetchCoordinatorTrainingGroups } from '../services/coordinator';
import type { AuthenticatedUser } from '../services/authUser';
import { fetchManagedModules } from '../services/modules';
import { fetchManagedAssessments } from '../services/assessments';
import { facilitatorRecordToAccount, fetchMyFacilitators } from '../services/staff';
import { useCoordinatorScope } from '../hooks/useCoordinatorScope';
import { getCurrentAcademicYear } from '../utils/academicYear';

const PALETTE = ['#2563eb', '#f59e0b', '#10b981', '#ef4444', '#8b5cf6', '#06b6d4'];

type ReportProfile = 'executive' | 'academic' | 'operations';

/**
 * Everything the report renders, whatever the role. Both branches below produce
 * this same shape, so the rest of the component never needs to know which source
 * it came from — and never needs a second `isCoordinator ? … : …` per field.
 */
type ReportSource = {
  students: NstpStudent[];
  modules: NstpModule[];
  assessments: NstpAssessment[];
  facilitators: NstpAccount[];
  trainingGroups: NstpTrainingGroup[];
};

const EMPTY_REPORT_SOURCE: ReportSource = {
  students: [], modules: [], assessments: [], facilitators: [], trainingGroups: [],
};
export default function ReportsCenter({ user }: { user: AuthenticatedUser }) {
  if (user.role === 'student') return <StudentReports key={user.id} user={user} />;
  if (user.role === 'facilitator') return <FacilitatorReports key={user.id} user={user} />;
  return <StaffReports key={user.id} user={user} />;
}

function StaffReports({ user }: { user: Exclude<AuthenticatedUser, { role: 'student' }> }) {
  const [profile, setProfile] = useState<ReportProfile>('executive');
  const [exportState, setExportState] = useState<'idle' | 'working' | 'error'>('idle');

  const isCoordinator = user.role === 'coordinator';
  const coordinatorScope = useCoordinatorScope(isCoordinator ? user : null);

  const isAdmin = user.role === 'admin';
  const studentQuery = useStudents({ enabled: isAdmin });
  const moduleQuery = useModules({ enabled: isAdmin });
  const assessmentQuery = useAssessments({ enabled: isAdmin });
  const accountQuery = useAccounts({ enabled: isAdmin });
  const groupQuery = useTrainingGroups({ enabled: isAdmin });
  const { data: serverStudents = [] } = studentQuery;
  const { data: serverModules = [] } = moduleQuery;
  const { data: serverAssessments = [] } = assessmentQuery;
  const { data: serverAccounts = [] } = accountQuery;
  const { data: serverTrainingGroups = [] } = groupQuery;
  const adminQueries = [studentQuery, moduleQuery, assessmentQuery, accountQuery, groupQuery];
  const adminLoading = isAdmin && adminQueries.some(query => query.isPending);
  const adminFailed = isAdmin && adminQueries.some(query => query.isError);

  const adminData: ReportSource = useMemo(() => ({
    students: serverStudents,
    modules: serverModules,
    assessments: serverAssessments,
    facilitators: serverAccounts.filter((account) => account.role === 'facilitator'),
    trainingGroups: serverTrainingGroups,
  }), [serverStudents, serverModules, serverAssessments, serverAccounts, serverTrainingGroups]);

  const [coordinatorData, setCoordinatorData] = useState<ReportSource>(EMPTY_REPORT_SOURCE);
  const [coordinatorLoading, setCoordinatorLoading] = useState(isCoordinator);
  const [coordinatorError, setCoordinatorError] = useState<string | null>(null);
  const [coordinatorReload, setCoordinatorReload] = useState(0);
  const [grades, setGrades] = useState<SemesterGrade[]>([]);
  const [gradeError, setGradeError] = useState<string | null>(null);
  const [gradesLoading, setGradesLoading] = useState(true);
  const [gradeReload, setGradeReload] = useState(0);

  useEffect(() => {
    // Deliberately keyed on the resolved scope: no request is issued, and no
    // figure is rendered, until the server has confirmed which program this
    // coordinator owns.
    if (!isCoordinator || !coordinatorScope.scope) return;
    let cancelled = false;
    setCoordinatorLoading(true);
    setCoordinatorError(null);

    (async () => {
      try {
        const moduleRecords = await fetchManagedModules('coordinator');
        // Student progress is measured against the published modules in this
        // coordinator's own scope, so the percentage comes from real records.
        const publishedTarget = moduleRecords.filter((module) => (module.status || 'DRAFT') === 'PUBLISHED').length;
        const [students, assessments, facilitators, trainingGroups] = await Promise.all([
          fetchCoordinatorStudents(publishedTarget),
          fetchManagedAssessments('coordinator'),
          fetchMyFacilitators(),
          fetchCoordinatorTrainingGroups(),
        ]);
        if (cancelled) return;
        setCoordinatorData({
          students,
          modules: moduleRecords,
          assessments,
          facilitators: facilitators.map(facilitatorRecordToAccount),
          trainingGroups,
        });
      } catch (error) {
        if (cancelled) return;
        // The report renders an explicit failure rather than falling back to the
        // snapshot store, which would silently show unrelated data.
        setCoordinatorData(EMPTY_REPORT_SOURCE);
        setCoordinatorError(error instanceof Error ? error.message : 'Unable to load component report data.');
      } finally {
        if (!cancelled) setCoordinatorLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [isCoordinator, coordinatorScope.scope, coordinatorReload]);

  // The single fork in the data path. A coordinator's figures come only from
  // coordinator-scoped endpoints; every other role reads the snapshot store,
  // which is correct for them because it is populated from the admin endpoints
  // their session is entitled to.
  const { students, modules, assessments, facilitators, trainingGroups } = isCoordinator
    ? coordinatorData
    : adminData;

  useEffect(() => {
    const schoolYear = getCurrentAcademicYear();
    let cancelled = false;
    setGrades([]);
    setGradeError(null);
    setGradesLoading(true);
    if (!isAdmin && !(isCoordinator && coordinatorScope.scope)) return;
    fetchAllSemesterGrades(isAdmin ? fetchAdminGrades : fetchCoordinatorGrades, schoolYear)
      .then(rows => { if (!cancelled) setGrades(rows); })
      .catch(error => { if (!cancelled) setGradeError(error instanceof Error ? error.message : 'Unable to load grades.'); })
      .finally(() => { if (!cancelled) setGradesLoading(false); });
    return () => { cancelled = true; };
  }, [user.id, isAdmin, isCoordinator, coordinatorScope.scope, gradeReload]);

  const roleScopedAssessments = useMemo(() => {
    if (user.role === 'facilitator') {
      return assessments.filter((assessment) => assessment.ownerId === user.id);
    }
    return assessments;
  }, [assessments, user.id, user.role]);

  const statusData = useMemo(() => {
    const source = students;
    const counts = source.reduce(
      (acc, student) => {
        acc[student.status] += 1;
        return acc;
      },
      { active: 0, pending: 0, graduated: 0 },
    );

    return [
      { name: 'Active', value: counts.active },
      { name: 'Pending', value: counts.pending },
      { name: 'Graduated', value: counts.graduated },
    ];
  }, [students, user.role]);

  const componentData = useMemo(() => {
    const source = students;
    const map = source.reduce<Record<string, number>>((acc, student) => {
      // Students without a component are counted as unassigned rather than
      // folded into a component they were never placed in.
      const bucket = student.component ?? UNASSIGNED_COMPONENT_LABEL;
      acc[bucket] = (acc[bucket] || 0) + 1;
      return acc;
    }, {});

    return Object.entries(map).map(([name, value]) => ({ name, value }));
  }, [students, user.role]);

  const progressBandData = useMemo(() => {
    const source = students;
    return [
      { band: '0-49', students: source.filter((student) => student.progress < 50).length },
      { band: '50-69', students: source.filter((student) => student.progress >= 50 && student.progress < 70).length },
      { band: '70-89', students: source.filter((student) => student.progress >= 70 && student.progress < 90).length },
      { band: '90-100', students: source.filter((student) => student.progress >= 90).length },
    ];
  }, [students, user.role]);

  const trendData = useMemo(() => {
    const source = students;
    return [...source]
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 10)
      .map((student) => ({
        label: student.name.split(' ')[0],
        progress: student.progress,
        assessments: student.assessments,
      }));
  }, [students, user.role]);

  const difficultyData = useMemo(() => {
    const map = modules.reduce<Record<string, number>>((acc, module) => {
      acc[module.difficulty] = (acc[module.difficulty] || 0) + 1;
      return acc;
    }, {});
    return Object.entries(map).map(([name, value]) => ({ name, value }));
  }, [modules]);

  const totalStudents = students.length;
  const avgProgress = totalStudents > 0
    ? Math.round((students).reduce((sum, student) => sum + student.progress, 0) / totalStudents)
    : 0;
  const completionRate = totalStudents > 0
    ? Math.round(((students).filter((student) => student.progress === 100).length / totalStudents) * 100)
    : 0;

  const publishedAssessments = roleScopedAssessments.filter((assessment) => assessment.status === 'published').length;
  const totalModuleHours = modules.reduce((sum, module) => sum + module.hours, 0);
  const modulesWithTests = modules.filter((module) => assessments.some((assessment) => assessment.status === 'published' && assessment.moduleId === module.id)).length;
  const majorExams = assessments.filter((assessment) => assessment.status === 'published' && assessment.type === 'exam').length;
  const studentsNeedingIntervention = (students).filter((student) => student.progress < 70).length;
  const topPerformer = [...(students)].sort((a, b) => b.progress - a.progress)[0];

  const reportRows = useMemo(() => {
    const source = students;
    return source.map((student: NstpStudent) => [
      student.studentId || student.id,
      student.name,
      student.email,
      student.degreeProgram || '',
      student.assignedMunicipality || student.municipality || '',
      student.facilitatorName || '',
      student.component ?? UNASSIGNED_COMPONENT_LABEL,
      `${student.progress}%`,
      String(student.assessments),
      student.status,
    ]);
  }, [students, user.role]);

  const gradeRows = useMemo(() => {
    const sourceIds = new Set((students).flatMap((student) => [student.studentId, student.id].filter(Boolean)));
    return grades
      .filter((grade) => sourceIds.has(grade.student?.studentNumber || grade.studentId))
      .map((grade) => [
        grade.student?.studentNumber || grade.studentId,
        grade.schoolYear,
        grade.semester === 'FIRST' ? 'First Semester' : 'Second Semester',
        grade.percentEquivalent,
        grade.numericalEquivalent,
        grade.classification.replace(/_/g, ' '),
        grade.remarks || '',
        grade.isReleased ? 'Released' : 'Held',
        new Date(grade.updatedAt).toLocaleString(),
      ]);
  }, [grades, students, user.role]);

  const facilitatorRows = useMemo(() => facilitators.map((facilitator) => [
    facilitator.name,
    facilitator.email,
    facilitator.municipalities?.join(', ') || 'Unassigned',
    String(students.filter((student) => student.facilitatorId === facilitator.id || facilitator.municipalities?.includes((student.assignedMunicipality || student.municipality) as any)).length),
  ]), [facilitators, students]);

  const trainingGroupRows = useMemo(() => trainingGroups.map((group) => [
    group.schoolYear,
    group.semester,
    group.component,
    group.facilitatorName,
    group.municipality || 'Program based',
    group.programHandles.join(', '),
    String(group.studentCount),
    group.studentCount > group.maxRecommendedLoad ? 'Over recommended load' : 'Within load',
  ]), [trainingGroups]);

  const exportExcel = async () => {
    setExportState('working');

    try {

    const summaryAoA = [
      ['NSTP Report Summary'],
      ['Role', user.role],
      ...(isCoordinator ? [['Component Scope', coordinatorScope.label]] : []),
      ['Profile', profile],
      ['Generated At', new Date().toLocaleString()],
      ['Total Students', String(totalStudents)],
      ['Average Progress', `${avgProgress}%`],
      ['Completion Rate', `${completionRate}%`],
      ['Published Assessments', String(publishedAssessments)],
      ['Total Modules', String(modules.length)],
      ['Total Module Hours', String(totalModuleHours)],
    ];

    const studentRows = [
      ['Student ID', 'Name', 'Email', 'Program', 'Municipality', 'Facilitator', 'Component', 'Progress', 'Assessments', 'Status'],
      ...reportRows,
    ];

    const gradeRowsForExport = [
      ['Student ID', 'School Year', 'Semester', 'Percent Grade', 'Numerical Grade', 'Classification', 'Remarks', 'Release Status', 'Updated At'],
      ...gradeRows,
    ];

    const moduleRows = [
      ['Module', 'Difficulty', 'Hours', 'Updated At'],
      ...modules.map((module) => [module.title, module.difficulty, module.hours, module.updatedAt]),
    ];

    const assessmentRows = [
      ['Assessment', 'Type', 'Status', 'Owner', 'Passing Score', 'Questions'],
      ...roleScopedAssessments.map((assessment) => [
        assessment.title,
        assessment.type,
        assessment.status,
        assessment.ownerName,
        assessment.passingScore,
        assessment.questions.length,
      ]),
    ];

    const facilitatorRowsForExport = [
      ['Facilitator', 'Email', 'Municipalities', 'Students'],
      ...facilitatorRows,
    ];

    const trainingGroupRowsForExport = [
      ['School Year', 'Semester', 'Component', 'Facilitator', 'Municipality', 'Program Handles', 'Students', 'Load Status'],
      ...trainingGroupRows,
    ];

      const blob = new Blob([createXlsxWorkbook([
        { name: 'Summary', rows: summaryAoA },
        { name: 'Students', rows: studentRows },
        { name: 'Grades', rows: gradeRowsForExport },
        { name: 'Modules', rows: moduleRows },
        { name: 'Assessments', rows: assessmentRows },
        { name: 'Facilitators', rows: facilitatorRowsForExport },
        { name: 'Training Groups', rows: trainingGroupRowsForExport },
      ])], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `nstp-reports-${new Date().toISOString().slice(0, 10)}.xlsx`;
      link.click();
      URL.revokeObjectURL(url);
      setExportState('idle');
    } catch {
      setExportState('error');
    }
  };

  const exportPdf = async () => {
    setExportState('working');

    try {
      const [jspdfModule, autoTableModule] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
      ]);
      const JsPDF = jspdfModule.default;
      const autoTable = autoTableModule.default;

      const doc = new JsPDF({ orientation: 'landscape' });

    doc.setFontSize(16);
    doc.text('NSTP Analytics Report', 14, 14);
    doc.setFontSize(10);
    doc.text(`Generated: ${new Date().toLocaleString()}`, 14, 21);
    doc.text(`Role: ${String(user.role).toUpperCase()}  |  Profile: ${profile.toUpperCase()}${isCoordinator ? `  |  Component: ${coordinatorScope.label}` : ''}`, 14, 27);

      const addReportTable = (title: string, head: string[], body: string[][], color: [number, number, number]) => {
        const currentY = ((doc as any).lastAutoTable?.finalY || 34) + 12;
        if (currentY > 170) doc.addPage();
        const startY = currentY > 170 ? 24 : ((doc as any).lastAutoTable?.finalY || 28) + 18;
        doc.setFontSize(11);
        doc.text(title, 14, startY - 4);
        autoTable(doc, {
          startY,
          head: [head],
          body,
          styles: { fontSize: 7, overflow: 'linebreak', cellPadding: 2 },
          headStyles: { fillColor: color },
          margin: { left: 14, right: 14 },
        });
      };

      autoTable(doc, {
        startY: 34,
        head: [['Metric', 'Value']],
        body: [
          ['Total Students', String(totalStudents)],
          ['Average Progress', `${avgProgress}%`],
          ['Completion Rate', `${completionRate}%`],
          ['Published Assessments', String(publishedAssessments)],
          ['Total Modules', String(modules.length)],
          ['Total Module Hours', String(totalModuleHours)],
        ],
        styles: { fontSize: 9 },
        headStyles: { fillColor: [37, 99, 235] },
      });

      addReportTable('Student Roster', ['Student ID', 'Name', 'Email', 'Program', 'Municipality', 'Facilitator', 'Component', 'Progress', 'Assessments', 'Status'], reportRows, [15, 118, 110]);
      addReportTable('Grade Records', ['Student ID', 'School Year', 'Semester', 'Percent', 'Numerical', 'Classification', 'Remarks', 'Release', 'Updated'], gradeRows, [37, 99, 235]);
      addReportTable('Module Library', ['Module', 'Component', 'Difficulty', 'Hours', 'Source'], modules.map((module) => [
        module.title,
        module.component || 'Common',
        module.difficulty,
        String(module.hours),
        module.sourceDocument || 'System',
      ]), [79, 70, 229]);
      addReportTable('Assessment Bank', ['Assessment', 'Type', 'Status', 'Owner', 'Passing', 'Questions'], roleScopedAssessments.map((assessment) => [
        assessment.title,
        assessment.type,
        assessment.status,
        assessment.ownerName,
        `${assessment.passingScore}%`,
        String(assessment.questions.length),
      ]), [234, 88, 12]);
      // Both collections are safe for a coordinator, and for the same reason: the
      // rows came from scoped endpoints. Facilitators from
      // /coordinators/facilitators, which returns only the facilitators they own;
      // training groups from /nstp/coordinators/component/training-groups, whose
      // query restricts the rows to the coordinator's own components. The PDF
      // used to omit training groups for coordinators — a leftover from before
      // that endpoint existed — while the on-screen table and the XLSX export
      // already included them, so the same report disagreed with itself.
      if (user.role === 'admin' || isCoordinator) {
        addReportTable('Facilitator Assignments', ['Facilitator', 'Email', 'Municipalities', 'Students'], facilitatorRows, [8, 145, 178]);
        addReportTable('Training Groups', ['School Year', 'Semester', 'Component', 'Facilitator', 'Municipality', 'Programs', 'Students', 'Load'], trainingGroupRows, [22, 163, 74]);
      }

      doc.save(`nstp-reports-${new Date().toISOString().slice(0, 10)}.pdf`);
      setExportState('idle');
    } catch {
      setExportState('error');
    }
  };

  // A coordinator report is component-specific, so it stays behind the same gate
  // as the rest of the coordinator surface: nothing is rendered or exported
  // until the server has confirmed the assigned program. Falling through to a
  // default would produce a report labelled with the wrong component.
  if (isCoordinator && coordinatorScope.state.status !== 'ready') {
    return (
      <div className="grid min-h-[60vh] place-items-center p-8">
        <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm dark:border-slate-800 dark:bg-slate-950">
          {coordinatorScope.state.status === 'resolving' ? (
            <div role="status" className="space-y-3">
              <Loader2 className="mx-auto h-8 w-8 animate-spin text-blue-700" aria-hidden="true" />
              <p className="text-lg font-semibold text-slate-900 dark:text-slate-100">Confirming your coordinator program…</p>
              <p className="text-sm text-slate-500 dark:text-slate-400">Reports stay hidden until the server confirms your assigned NSTP program.</p>
            </div>
          ) : (
            <div role="alert" className="space-y-3">
              <ShieldAlert className="mx-auto h-8 w-8 text-rose-600" aria-hidden="true" />
              <p className="text-lg font-semibold text-slate-900 dark:text-slate-100">Coordinator program unavailable</p>
              <p className="text-sm text-slate-500 dark:text-slate-400">{coordinatorScope.state.message}</p>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="bento-screen space-y-4 overflow-auto pr-1">
      <div className="bento-panel animate-rise-in p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-[0.16em] font-semibold text-blue-700 dark:text-blue-300">Reports Module</p>
            <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
              {isCoordinator ? `${coordinatorScope.label} Analytics and Decision Dashboard` : 'Analytics and Decision Dashboard'}
            </h2>
            <p className="text-sm text-slate-600 mt-1 dark:text-slate-300">
              {isCoordinator
                ? `Every figure below is restricted by the server to your ${coordinatorScope.label} component records.`
                : 'Centralized reporting with export-ready data for academic planning and program governance.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={exportPdf}
              disabled={exportState === 'working' || adminLoading || adminFailed || coordinatorLoading || gradesLoading || !!gradeError || !!coordinatorError}
              className="clickable-button inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <FileDown className="w-4 h-4 text-rose-600" />
              Export PDF
            </button>
            <button
              onClick={exportExcel}
              disabled={exportState === 'working' || adminLoading || adminFailed || coordinatorLoading || gradesLoading || !!gradeError || !!coordinatorError}
              className="clickable-button inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-700 to-cyan-500 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Export Excel
            </button>
          </div>
        </div>
        {exportState === 'working' && (
          <p role="status" className="mt-3 text-sm text-slate-600 dark:text-slate-300">Preparing export file...</p>
        )}
        {exportState === 'error' && (
          <p role="alert" className="mt-3 text-sm text-rose-600 dark:text-rose-300">Export failed. Please try again.</p>
        )}
        {isCoordinator && coordinatorLoading && (
          <p role="status" className="mt-3 inline-flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Loading {coordinatorScope.label} component records…
          </p>
        )}
        {isCoordinator && !coordinatorLoading && coordinatorError && (
          <p role="alert" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200">
            {coordinatorError} <button className="underline" onClick={() => setCoordinatorReload(value => value + 1)}>Retry</button>
          </p>
        )}
        {adminLoading && <p role="status" className="mt-3 text-sm">Loading academic records…</p>}
        {adminFailed && <p role="alert" className="mt-3 text-sm text-rose-700 dark:text-rose-300">Academic records could not be verified. <button className="underline" onClick={() => { void Promise.all(adminQueries.map(query => query.refetch())); }}>Retry</button></p>}
        {gradesLoading && <p role="status" className="mt-3 text-sm">Loading complete semester grade records…</p>}
        {gradeError && (
          <p role="alert" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200">
            Grade data is unavailable: {gradeError} <button className="underline" onClick={() => setGradeReload(value => value + 1)}>Retry</button>
          </p>
        )}
        {isCoordinator && !coordinatorLoading && !coordinatorError && students.length === 0 && (
          <p className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
            No students are enrolled in {coordinatorScope.label} yet, so the figures below are all zero.
          </p>
        )}
      </div>

      {!(adminLoading || adminFailed || coordinatorLoading || coordinatorError || gradesLoading || gradeError) && <>
      <div className="grid gap-3 lg:grid-cols-3">
        <div className="bento-panel p-4">
          <p className="text-xs uppercase tracking-[0.16em] font-semibold text-blue-700 dark:text-blue-300">Executive Summary</p>
          <h3 className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100">{studentsNeedingIntervention} students need intervention</h3>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Prioritize learners below 70% progress for mentoring, remediation, and schedule follow-ups.</p>
        </div>
        <div className="bento-panel p-4">
          <p className="text-xs uppercase tracking-[0.16em] font-semibold text-emerald-700 dark:text-emerald-300">Top Performer</p>
          <h3 className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100">{topPerformer?.name || 'N/A'} - {topPerformer?.progress || 0}%</h3>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Highlight best-performing students as peer mentors to improve cohort outcomes.</p>
        </div>
        <div className="bento-panel p-4">
          <p className="text-xs uppercase tracking-[0.16em] font-semibold text-blue-700 dark:text-blue-300">Objective Coverage</p>
          <h3 className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100">{totalModuleHours}/25 hours tracked</h3>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{modulesWithTests}/{modules.length} modules have tests and {majorExams} major exam{majorExams === 1 ? '' : 's'} are published.</p>
        </div>
      </div>

      <div className="grid md:grid-cols-4 gap-4">
        <div className="posh-kpi animate-rise-in stagger-1">
          <p className="text-xs uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">Total students</p>
          <p className="mt-1 text-3xl font-bold text-slate-900 dark:text-slate-100">{totalStudents}</p>
        </div>
        <div className="posh-kpi animate-rise-in stagger-2">
          <p className="text-xs uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">Average progress</p>
          <p className="mt-1 text-3xl font-bold text-blue-700 dark:text-blue-300">{avgProgress}%</p>
        </div>
        <div className="posh-kpi animate-rise-in stagger-3">
          <p className="text-xs uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">Completion rate</p>
          <p className="mt-1 text-3xl font-bold text-emerald-600 dark:text-emerald-300">{completionRate}%</p>
        </div>
        <div className="posh-kpi animate-rise-in">
          <p className="text-xs uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">Published assessments</p>
          <p className="mt-1 text-3xl font-bold text-amber-600 dark:text-amber-300">{publishedAssessments}</p>
        </div>
      </div>

      <div className="bento-panel animate-rise-in p-5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
            <Filter className="w-4 h-4 text-blue-700" />
            Report profile
          </div>
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-950">
            <button
              onClick={() => setProfile('executive')}
              className={`clickable-button px-3 py-1.5 rounded-lg text-sm font-semibold ${profile === 'executive' ? 'bg-blue-700 text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'}`}
            >
              Executive
            </button>
            <button
              onClick={() => setProfile('academic')}
              className={`clickable-button px-3 py-1.5 rounded-lg text-sm font-semibold ${profile === 'academic' ? 'bg-blue-700 text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'}`}
            >
              Academic
            </button>
            <button
              onClick={() => setProfile('operations')}
              className={`clickable-button px-3 py-1.5 rounded-lg text-sm font-semibold ${profile === 'operations' ? 'bg-blue-700 text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'}`}
            >
              Operations
            </button>
          </div>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900">
          <h3 className="font-semibold text-slate-900 dark:text-slate-100 mb-3 inline-flex items-center gap-2">
            <Gauge className="w-4 h-4 text-blue-700" />
            Status Distribution
          </h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
              <BarChart data={statusData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="name" />
                <YAxis allowDecimals={false} />
                <Tooltip />
                <Bar dataKey="value" fill="#2563eb" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900">
          <h3 className="font-semibold text-slate-900 dark:text-slate-100 mb-3 inline-flex items-center gap-2">
            <Layers className="w-4 h-4 text-amber-600" />
            Component Distribution
          </h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
              <PieChart>
                <Pie data={componentData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={88} label>
                  {componentData.map((item, index) => (
                    <Cell key={`component-${item.name}`} fill={PALETTE[index % PALETTE.length]} />
                  ))}
                </Pie>
                <Tooltip />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900">
          <h3 className="font-semibold text-slate-900 dark:text-slate-100 mb-3 inline-flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-600" />
            Progress Band Analysis
          </h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
              <BarChart data={progressBandData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="band" />
                <YAxis allowDecimals={false} />
                <Tooltip />
                <Bar dataKey="students" fill="#0ea5e9" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900">
          <h3 className="font-semibold text-slate-900 dark:text-slate-100 mb-3">Student Progress and Assessments</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
              <LineChart data={trendData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" />
                <YAxis />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="progress" stroke="#2563eb" strokeWidth={2} />
                <Line type="monotone" dataKey="assessments" stroke="#f59e0b" strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900">
        <h3 className="font-semibold text-slate-900 dark:text-slate-100 mb-3">Module Difficulty Mix</h3>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
            <BarChart data={difficultyData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="name" />
              <YAxis allowDecimals={false} />
              <Tooltip />
              <Bar dataKey="value" fill="#7c3aed" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      </>}
    </div>
  );
}
