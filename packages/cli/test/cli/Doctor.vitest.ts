// Third-party imports
import { describe, expect, it } from 'vitest';

import { type DoctorReport, writeDoctorReport } from '@cli/runtime/doctor';
import type { CliContext } from '@cli/runtime/platform/cliContext';
import { useCapturedStdio } from '@test/cli/fixtures/streamWriteSpy';
import { createTestCliContext } from '@test/cli/fixtures/cliContext';

const context: CliContext = createTestCliContext({
  cwd: '/workspace',
  resourcesPath: '/resources',
});

describe('CLI doctor', () => {
  const written = useCapturedStdio();

  it('redacts email-like values in check messages and hints', () => {
    const report: DoctorReport = {
      ok: true,
      checks: [
        {
          id: 'config',
          name: 'Config',
          status: 'warn',
          message: 'Workspace config references owner@example.edu.',
          hint: 'Ask admin@example.edu to update it.',
        },
      ],
    };

    writeDoctorReport(context, report);

    expect(written.stdout).toContain(
      'Workspace config references o***@e***.edu.',
    );
    expect(written.stdout).not.toContain('owner@example.edu');
    expect(written.stdout).not.toContain('admin@example.edu');
  });
});
