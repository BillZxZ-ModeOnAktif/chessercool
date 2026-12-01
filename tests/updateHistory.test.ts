import { describe, expect, it } from 'vitest';
import { addEntry, parseUpdateHistory, reconcile, type UpdateHistoryEntry } from '../shared/updateHistory';

const e = (over: Partial<UpdateHistoryEntry> = {}): UpdateHistoryEntry => ({ version: '1.1.0', from: '1.0.0', at: '2026-01-01T00:00:00Z', outcome: 'installing', ...over });

describe('update history', () => {
  it('marks an install as done when the app now runs the target version or newer', () => {
    expect(reconcile([e()], '1.1.0')[0].outcome).toBe('installed');
    expect(reconcile([e()], '1.2.0')[0].outcome).toBe('installed');
  });
  it('marks an install as failed when the app is still on the old version, and says user data was not touched', () => {
    const r = reconcile([e()], '1.0.0')[0];
    expect(r.outcome).toBe('failed');
    expect(r.note).toMatch(/still on 1\.0\.0/);
    expect(r.note).toMatch(/not touched/);
  });
  it('leaves other outcomes alone', () => {
    const h = [e({ outcome: 'downloaded' }), e({ outcome: 'interrupted', note: 'x' }), e({ outcome: 'installed' })];
    expect(reconcile(h, '1.0.0')).toEqual(h);
  });
  it('keeps newest first and caps the length', () => {
    let h: UpdateHistoryEntry[] = [];
    for (let i = 0; i < 30; i++) h = addEntry(h, e({ version: `1.${i}.0` }));
    expect(h).toHaveLength(20);
    expect(h[0].version).toBe('1.29.0');
  });
  it('drops malformed entries from a damaged file', () => {
    expect(parseUpdateHistory('nope')).toEqual([]);
    expect(parseUpdateHistory([e(), { version: 1 }, null, e({ outcome: 'bogus' as never })])).toEqual([e()]);
  });
});
