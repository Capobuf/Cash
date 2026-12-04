import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';

const run = promisify(execFile);

/**
 * Runs Electron on a test runner script and returns its output. On Windows
 * the first concurrent launches of electron.exe can fail with EBUSY while the
 * file is still locked (scanned): only that spawn error is retried, a few
 * times; a process that started and failed is never run again.
 */
export async function runElectron(args: string[], timeout: number) {
  const electron = createRequire(import.meta.url)('electron') as string;
  for (let attempt = 1; ; attempt++) {
    try {
      return await run(electron, args, {
        timeout,
        windowsHide: true,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
        maxBuffer: 1024 * 1024,
      });
    } catch (error) {
      const failure = error as NodeJS.ErrnoException;
      if (
        failure.code !== 'EBUSY' ||
        failure.syscall !== 'spawn' ||
        attempt === 5
      )
        throw error;
      await new Promise((done) => setTimeout(done, attempt * 1000));
    }
  }
}
