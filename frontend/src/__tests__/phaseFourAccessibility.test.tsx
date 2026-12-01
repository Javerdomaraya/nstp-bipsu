import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFile } from 'node:fs/promises';
import { BookOpen } from 'lucide-react';
import PageHeader from '../components/layout/PageHeader';
import CollapsibleRoleSidebar from '../components/layout/CollapsibleRoleSidebar';
import DataTable from '../components/common/DataTable';
import StatCard from '../components/common/StatCard';

describe('shared portal accessibility', () => {
  it('gives search an accessible name and renders header actions once', () => {
    const html = renderToStaticMarkup(<PageHeader title="Dashboard" searchPlaceholder="Search students" onSearchChange={() => {}} actionsSlot={<button>Notifications</button>} />);
    expect(html).toContain('aria-label="Search students"');
    expect(html.match(/>Notifications</g)).toHaveLength(1);
  });
  it('labels the active navigation page', () => {
    const html = renderToStaticMarkup(<CollapsibleRoleSidebar open={false} onClose={() => {}} portalLabel="Student Portal" groups={[{ items: [{ label: 'Modules', icon: BookOpen, active: true, onClick: () => {} }] }]} avatarLabel="ST" accountLabel="Student" accountTitle="Test" closeLabel="Close navigation" />);
    expect(html).toContain('aria-label="Student Portal navigation"');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('focus-within');
  });
  it('provides a visible error instead of an empty table, and labels the data table', () => {
    const props = { title: 'Students', data: [{ id: '1' }], columns: [{ key: 'id', header: 'ID' }], keyExtractor: (row: { id: string }) => row.id };
    const html = renderToStaticMarkup(<DataTable {...props} errorMessage="Could not load students" onRetry={() => {}} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain('Could not load students');
    expect(html).toContain('>Retry<');
    expect(renderToStaticMarkup(<DataTable {...props} />)).toContain('aria-label="Students"');
  });
  it('uses a native button for clickable statistic cards', () => {
    expect(renderToStaticMarkup(<StatCard title="Modules" value={3} icon={BookOpen} onClick={() => {}} />)).toMatch(/^<button[^>]*type="button"/);
  });
  it('announces authentication feedback and gives the login modal native focus isolation', async () => {
    const login = await readFile(new URL('../features/auth/pages/LoginPage.tsx', import.meta.url), 'utf8');
    expect(login).toContain('authDialogRef');
    expect(login).toContain('dialog.showModal()');
    expect(login).toContain('role="alert"');
    expect(login).toContain('role="status"');
    expect(login).toContain('aria-pressed={loginRole === role}');
  });
  it('does not ship hardcoded demo credentials or quick login controls', async () => {
    const login = await readFile(new URL('../features/auth/pages/LoginPage.tsx', import.meta.url), 'utf8');
    expect(login).not.toMatch(/SEEDED_PASSWORD|SEEDED_CREDENTIALS|COORDINATOR_ACCOUNTS|One-Click Fill & Sign In/);
  });
});
