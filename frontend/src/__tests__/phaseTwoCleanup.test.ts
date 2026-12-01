import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

describe('support workflow', () => {
  it('never creates a browser-only ticket containing personal details', async () => {
    const app = await readFile(new URL('../App.tsx', import.meta.url), 'utf8');
    expect(app).not.toContain('submitSupportTicket');
    expect(app).not.toContain("localStorage.setItem('nstp-support-tickets'");
    const cleanup = await readFile(new URL('../services/sessionIsolation.ts', import.meta.url), 'utf8');
    expect(cleanup).toContain("'nstp-support-tickets'");
    expect(app).toContain('NSTP Office');
  });
});
