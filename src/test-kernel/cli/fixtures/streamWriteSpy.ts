// Third-party imports
import { beforeEach, vi } from 'vitest';

/**
 * Spies on a Node write stream (`process.stdout` / `process.stderr`),
 * forwarding each chunk to `onChunk` and immediately invoking any completion
 * callback so call sites that `await stream.write(...)` resolve instead of
 * hanging.
 */
export function spyOnStreamWrite(
  stream: NodeJS.WriteStream,
  onChunk: (chunk: string) => void = () => {},
): ReturnType<typeof vi.spyOn> {
  return vi
    .spyOn(stream, 'write')
    .mockImplementation((chunk: unknown, ...rest: unknown[]) => {
      onChunk(String(chunk));
      // cast: a write's one function argument is its completion callback.
      const callback = rest.find((arg) => typeof arg === 'function') as
        | ((error?: Error | null) => void)
        | undefined;
      callback?.(null);
      return true;
    });
}

/**
 * What each test of the enclosing suite writes to `process.stdout` and
 * `process.stderr`, kept off the terminal. Call it once in a `describe` (or
 * at module scope): both strings start empty for every test, and the spies go
 * when the test ends.
 */
export function useCapturedStdio(): { stdout: string; stderr: string } {
  const written = { stdout: '', stderr: '' };
  beforeEach(() => {
    written.stdout = '';
    written.stderr = '';
    const spies = [
      spyOnStreamWrite(process.stdout, (chunk) => (written.stdout += chunk)),
      spyOnStreamWrite(process.stderr, (chunk) => (written.stderr += chunk)),
    ];
    return () => {
      for (const spy of spies) spy.mockRestore();
    };
  });
  return written;
}
