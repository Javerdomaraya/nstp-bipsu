import type { NstpStudent } from '../../../data/nstpData';
import { batchUpsert } from '../../../services/api';
import { parseStudentCsv } from '../../../utils/spreadsheet';
import { validateStudentImportRows } from '../../../utils/studentImport';

export async function importStudentCsv(file: File): Promise<{ errors: string[]; imported: number }> {
  const importedRows = await parseStudentCsv(file);
  const { errors, rows } = validateStudentImportRows(importedRows);
  if (errors.length > 0) return { errors, imported: 0 };
  const importedStudents: NstpStudent[] = rows.map(({ row, index, component, status }) => ({
    id: row.id || `student-import-${Date.now()}-${index}`,
    name: row.name,
    email: row.email,
    component,
    progress: row.progress,
    assessments: row.assessments,
    status: status ?? (row.progress === 100 ? 'graduated' : row.progress >= 70 ? 'active' : 'pending'),
    notes: row.notes,
    updatedAt: new Date().toISOString(),
  }));
  await batchUpsert('students', importedStudents);
  return { errors: [], imported: importedStudents.length };
}
