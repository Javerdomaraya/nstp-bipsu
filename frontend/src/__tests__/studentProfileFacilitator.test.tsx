import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StudentAcademicSection } from '../features/admin/components/StudentProfileModal';
import type { NstpStudent } from '../data/nstpData';

// Every other academic field is populated so "Not Available" can only come from
// the Facilitator row — the field this suite is about.
const BASE_STUDENT: NstpStudent = {
  id: 'user-stud-cwts-001',
  studentId: '21-10042',
  name: 'Javer Domaraya',
  email: 'student.cwts@bipsu.edu.ph',
  school: 'School of Technology and Computer Studies (STCS)',
  degreeProgram: 'BS in Computer Science',
  yearLevel: '1st Year',
  major: 'Computer Science',
  component: 'CWTS',
  progress: 0,
  assessments: 0,
  status: 'active',
  notes: '',
  updatedAt: '2026-11-05T00:00:00.000Z',
};

describe('StudentAcademicSection facilitator', () => {
  it('names the assigned facilitator instead of reporting none', () => {
    const html = renderToStaticMarkup(
      <StudentAcademicSection student={{ ...BASE_STUDENT, facilitatorName: 'Maria Santos' }} />,
    );

    expect(html).toContain('Maria Santos');
    expect(html).not.toContain('Not Available');
  });

  it('still reports none when no facilitator holds the student', () => {
    const html = renderToStaticMarkup(<StudentAcademicSection student={BASE_STUDENT} />);

    expect(html).toContain('Not Available');
  });
});
