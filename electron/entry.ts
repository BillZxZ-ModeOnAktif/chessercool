/**
 * Process entry point. The portable self-updater starts the freshly downloaded .exe with CVA_UPDATE_PLAN set; in that
 * mode the process only runs the update helper (no window, no single-instance lock, no engine) and then exits.
 * Otherwise this is the normal application.
 */
import { app } from 'electron';
import { HELPER_ENV, helperMain } from './portable/helper';

const plan = process.env[HELPER_ENV];
if (plan) {
  delete process.env[HELPER_ENV];
  helperMain(plan).then((code) => app.exit(code), () => app.exit(2));
} else {
  void import('./main');
}
