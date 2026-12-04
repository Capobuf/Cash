import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';

const run = promisify(execFile);

/**
 * Launch failures of the Windows runner, before the checks run: electron.exe
 * itself (spawn EBUSY) or the Chromium processes it starts cannot be created
 * while the executable is still locked by concurrent launches.
 */
function launchFailed(error: unknown) {
  const failure = error as NodeJS.ErrnoException & { stderr?: string };
  return (
    (failure.code === 'EBUSY' && failure.syscall === 'spawn') ||
    /GPU process launch failed/.test(failure.stderr ?? '')
  );
}

/**
 * Runs Electron on a test runner script and returns its output. Only launch
 * failures are retried, a few times: an assertion that fails without them
 * fails the test at once.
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
      if (!launchFailed(error) || attempt === 3) throw error;
      await new Promise((done) => setTimeout(done, attempt * 2000));
    }
  }
}
