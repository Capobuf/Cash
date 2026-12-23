import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Runs Electron on a test runner script and returns its output. */
export function runElectron(args: string[], timeout: number) {
  const electron = createRequire(import.meta.url)('electron') as string;
  return run(electron, args, {
    timeout,
    windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
    maxBuffer: 1024 * 1024,
  });
}
