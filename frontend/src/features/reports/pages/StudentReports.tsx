import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { StudentUser } from '../../../services/authUser';
import { fetchStudentReport } from '../../../services/studentLearning';
import { createXlsxWorkbook } from '../../../utils/xlsxExport';


export default function StudentReports({ user }: { user: StudentUser }) {
  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ['student-report', user.id],
    queryFn: () => fetchStudentReport(user.id),
  });
  const [exportError, setExportError] = useState(false);
  if (isPending) return <div role="status" className="bento-panel p-6">Loading verified student records…</div>;
  if (isError || !data) return <div role="alert" className="bento-panel p-6">Your report could not be verified. <button className="underline" onClick={() => void refetch()}>Retry</button></div>;

  const summary = [['Student', data.name], ['Student ID', data.studentNumber], ['Component', data.component], ['Modules completed', String(data.completed) + ' / ' + String(data.total)], ['Completed module hours', String(data.hours)]];
  const gradeRows = [['School year', 'Semester', 'Percent', 'Numerical grade', 'Classification'], ...data.grades.map(row => [row.schoolYear, row.semester, row.percentEquivalent, row.numericalEquivalent, row.classification])];
  const attemptRows = [['Assessment', 'Score', 'Submitted', 'Result'], ...data.attempts.map(row => [row.title, row.score == null ? 'Not scored' : String(row.score), row.submittedAt, row.passed ? 'Passed' : 'Not passed'])];
  const download = async (format: 'xlsx' | 'pdf') => {
    setExportError(false);
    try {
      if (format === 'xlsx') {
        const blob = new Blob([createXlsxWorkbook([{ name: 'Summary', rows: summary }, { name: 'Grades', rows: gradeRows }, { name: 'Recent assessments', rows: attemptRows }])], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'nstp-student-report.xlsx';
        link.click();
        URL.revokeObjectURL(url);
      } else {
        const [{ default: JsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
        const doc = new JsPDF();
        doc.text('NSTP Student Report', 14, 16);
        autoTable(doc, { startY: 22, body: summary });
        autoTable(doc, { head: [gradeRows[0]], body: gradeRows.slice(1) });
        autoTable(doc, { head: [attemptRows[0]], body: attemptRows.slice(1) });
        doc.save('nstp-student-report.pdf');
      }
    } catch { setExportError(true); }
  };
  return <div className="bento-screen space-y-4">
    <section className="bento-panel p-6 space-y-3">
      <h2 className="text-2xl font-bold">My NSTP report</h2>
      <p>{data.name} · {data.studentNumber} · {data.component}</p>
      <p>Completed modules: {data.completed} / {data.total} · Recorded module hours: {data.hours}</p>
      <div className="flex gap-3 flex-wrap">
        <button className="rounded-lg bg-blue-700 px-4 py-2 text-white" onClick={() => void download('pdf')}>Export PDF</button>
        <button className="rounded-lg bg-blue-700 px-4 py-2 text-white" onClick={() => void download('xlsx')}>Export Excel</button>
      </div>
      {exportError && <p role="alert">Unable to export your report. Try again.</p>}
    </section>
    <section className="bento-panel p-6 space-y-2">
      <h3 className="font-semibold">Released semester grades</h3>
      {data.grades.length === 0 ? <p>No released grades yet.</p> : data.grades.map(row => <p key={row.id}>{row.schoolYear} · {row.semester} · {row.percentEquivalent} · {row.numericalEquivalent} · {row.classification}</p>)}
    </section>
    <section className="bento-panel p-6 space-y-2">
      <h3 className="font-semibold">Recent assessment attempts</h3>
      {data.attempts.length === 0 ? <p>No recorded attempts yet.</p> : data.attempts.map((row, index) => <p key={index}>{row.title} · {row.score == null ? 'Not scored' : row.score} · {row.passed ? 'Passed' : 'Not passed'} · {new Date(row.submittedAt).toLocaleDateString()}</p>)}
    </section>
  </div>;
}
