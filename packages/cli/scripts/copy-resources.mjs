import { existsSync } from 'node:fs';
import { cp, rm } from 'node:fs/promises';
import path from 'node:path';

const source = path.resolve(import.meta.dirname, '../../extension/resources');
const target = path.resolve(import.meta.dirname, '../dist/resources');
const copy = (entry) =>
  cp(path.join(source, entry), path.join(target, entry), { recursive: true });

await rm(target, { recursive: true, force: true });
await copy('plugins');
// The trace viewer is built, not checked in. This package's `build` script
// builds it first; the journeys copy resources without it.
if (existsSync(path.join(source, 'traceViewer'))) await copy('traceViewer');
else
  console.warn('[copy-resources] skipping "traceViewer": it is not built yet');
