import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { FacilitatorUser } from '../../../services/authUser';
import { fetchInstructorClasses, fetchInstructorGradeRoster, type GradeRosterRow, type InstructorClass } from '../../../services/grades';
import { createXlsxWorkbook } from '../../../utils/xlsxExport';

export async function fetchFacilitatorReport(classId: string) {
  const classes = await fetchInstructorClasses();
  const assigned = classes.find(item => item.id === classId);
  if (!assigned) throw new Error('This class is not assigned to your account.');
  const filters = { schoolYear: assigned.schoolYear.replace(/^SY\s+/i, ''), semester: /^(second|2nd)/i.test(assigned.semester) ? 'SECOND' as const : 'FIRST' as const, pageSize: 100 };
  const roster: GradeRosterRow[] = [];
  let page = 1;
  let totalPages = 1;
  do {
    const result = await fetchInstructorGradeRoster(classId, { ...filters, page });
    if (!result.success || !Array.isArray(result.data)) throw new Error('The assigned class roster could not be verified.');
    roster.push(...result.data);
    totalPages = result.meta?.totalPages ?? 1;
    page++;
  } while (page <= totalPages);
  return { assigned, roster };
}

export default function FacilitatorReports({ user }: { user: FacilitatorUser }) {
  const classes = useQuery({ queryKey: ['facilitator-report-classes', user.id], queryFn: fetchInstructorClasses });
  const [selected, setSelected] = useState('');
  const classId = selected || classes.data?.[0]?.id || '';
  const report = useQuery({ queryKey: ['facilitator-report', user.id, classId], queryFn: () => fetchFacilitatorReport(classId), enabled: !!classId });
  const [exportError, setExportError] = useState(false);
  const download = async (format: 'xlsx' | 'pdf') => {
    if (!report.data) return;
    const { assigned, roster } = report.data;
    const summary = [['Class', assigned.name], ['School year', assigned.schoolYear], ['Semester', assigned.semester], ['Students', String(roster.length)], ['Grades recorded', String(roster.filter(row => row.grade).length)]];
    const rows = [['Student ID', 'Name', 'Percent', 'Numerical grade', 'Release status'], ...roster.map(row => [row.student.studentNumber, row.student.user.name, row.grade?.percentEquivalent ?? 'Not recorded', row.grade?.numericalEquivalent ?? 'Not recorded', row.grade ? (row.grade.isReleased ? 'Released' : 'Held') : 'Pending'])];
    setExportError(false);
    try {
      if (format === 'xlsx') {
        const blob = new Blob([createXlsxWorkbook([{ name: 'Summary', rows: summary }, { name: 'Grades', rows }])], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'nstp-assigned-class-report.xlsx';
        link.click();
        URL.revokeObjectURL(url);
      } else {
        const [{ default: JsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
        const doc = new JsPDF();
        doc.text('NSTP Assigned Class Report', 14, 16);
        autoTable(doc, { startY: 22, body: summary });
        autoTable(doc, { head: [rows[0]], body: rows.slice(1) });
        doc.save('nstp-assigned-class-report.pdf');
      }
    } catch { setExportError(true); }
  };
  if (classes.isPending) return <div role="status" className="bento-panel p-6">Loading assigned classes…</div>;
  if (classes.isError) return <div role="alert" className="bento-panel p-6">Unable to verify assigned classes. <button className="underline" onClick={() => void classes.refetch()}>Retry</button></div>;
  if (!classId) return <div className="bento-panel p-6">No classes are assigned to your account.</div>;
  return <div className="bento-screen space-y-4">
    <section className="bento-panel p-6 space-y-3">
      <h2 className="text-2xl font-bold">Assigned class reports</h2>
      <label className="block">Class <select className="ml-2 rounded-lg border p-2 dark:bg-slate-900" value={classId} onChange={event => setSelected(event.target.value)}>
        {classes.data?.map((item: InstructorClass) => <option key={item.id} value={item.id}>{item.name} · {item.schoolYear} · {item.semester}</option>)}
      </select></label>
      {report.isPending ? <p role="status">Loading verified grade roster…</p> : report.isError || !report.data ? <p role="alert">Unable to verify the report. <button className="underline" onClick={() => void report.refetch()}>Retry</button></p> : <>
        <p>{report.data.roster.length} assigned students · {report.data.roster.filter(row => row.grade).length} recorded grades</p>
        <div className="flex flex-wrap gap-3">
          <button className="rounded-lg bg-blue-700 px-4 py-2 text-white" onClick={() => void download('pdf')}>Export PDF</button>
          <button className="rounded-lg bg-blue-700 px-4 py-2 text-white" onClick={() => void download('xlsx')}>Export Excel</button>
        </div>
        {exportError && <p role="alert">Unable to export the report.</p>}
        <div className="overflow-x-auto"><table className="w-full text-left text-sm">
          <thead><tr>{['Student ID', 'Name', 'Percent', 'Numerical grade', 'Release status'].map(header => <th key={header} className="p-2">{header}</th>)}</tr></thead>
          <tbody>{report.data.roster.map(row => <tr key={row.student.id} className="border-t"><td className="p-2">{row.student.studentNumber}</td><td className="p-2">{row.student.user.name}</td><td className="p-2">{row.grade?.percentEquivalent ?? '—'}</td><td className="p-2">{row.grade?.numericalEquivalent ?? '—'}</td><td className="p-2">{row.grade ? (row.grade.isReleased ? 'Released' : 'Held') : 'Pending'}</td></tr>)}</tbody>
        </table></div>
      </>}
    </section>
  </div>;
}
