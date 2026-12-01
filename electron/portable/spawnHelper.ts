import { spawn } from 'node:child_process';
import path from 'node:path';
import { HELPER_ENV, cleanEnv } from './helper';

/** Start `exe` detached in helper mode for `planFile`. Resolves when the process has really started. */
export function spawnHelper(exe: string, planFile: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, [], { detached: true, stdio: 'ignore', cwd: path.dirname(exe), env: { ...cleanEnv(), [HELPER_ENV]: planFile } });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}
