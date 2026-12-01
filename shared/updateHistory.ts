import { z } from 'zod';
import { compareSemver } from './semver';

/**
 * A small log of what the updater did, shown in Settings. The key piece is `reconcile`: when the app restarts after an
 * "installing" entry, the running version tells whether the installer really finished — nothing is assumed.
 */
export const updateHistoryEntrySchema = z.object({
  version: z.string().max(64),
  from: z.string().max(64),
  at: z.string().max(40),
  outcome: z.enum(['downloaded', 'installing', 'installed', 'failed', 'interrupted']),
  note: z.string().max(300).optional(),
});
export type UpdateHistoryEntry = z.infer<typeof updateHistoryEntrySchema>;

const MAX_ENTRIES = 20;

export function parseUpdateHistory(raw: unknown): UpdateHistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: UpdateHistoryEntry[] = [];
  for (const item of raw) {
    const r = updateHistoryEntrySchema.safeParse(item);
    if (r.success) out.push(r.data);
  }
  return out.slice(0, MAX_ENTRIES);
}

/** Newest first, capped. */
export function addEntry(history: UpdateHistoryEntry[], entry: UpdateHistoryEntry): UpdateHistoryEntry[] {
  return [entry, ...history].slice(0, MAX_ENTRIES);
}

/**
 * Resolve entries left in "installing" by a previous run, using the version that is running now.
 * Running the target (or newer) version means the install completed; anything else means it did not.
 */
export function reconcile(history: UpdateHistoryEntry[], currentVersion: string): UpdateHistoryEntry[] {
  return history.map((h) => {
    if (h.outcome !== 'installing') return h;
    const cmp = compareSemver(currentVersion, h.version);
    return cmp !== null && cmp >= 0
      ? { ...h, outcome: 'installed' as const, note: undefined }
      : { ...h, outcome: 'failed' as const, note: `The app is still on ${currentVersion}; the installer did not finish. Your settings and history were not touched.` };
  });
}

/** The portable helper reported that an update did not complete (and what it did about it): make the history say so. */
export function applyHelperFailure(history: UpdateHistoryEntry[], f: { from: string; version: string; at: string; note: string }): UpdateHistoryEntry[] {
  const note = f.note.slice(0, 300);
  const i = history.findIndex((h) => h.version === f.version && h.from === f.from && (h.outcome === 'failed' || h.outcome === 'installing'));
  if (i >= 0) return history.map((h, k) => (k === i ? { ...h, outcome: 'failed' as const, note } : h));
  return addEntry(history, { version: f.version, from: f.from, at: f.at, outcome: 'failed', note });
}
