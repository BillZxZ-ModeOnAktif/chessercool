import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { HistoryEntry } from '../shared/types';

/**
 * SQLite storage (Node's built-in `node:sqlite` — no native module to rebuild for Electron).
 * Schema changes are append-only migrations keyed by PRAGMA user_version. A migration may add tables/columns and
 * copy data, but never drops user data; an app update therefore cannot lose history.
 */
export interface Migration { version: number; sql: string }

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('fen','pgn','screenshot','capture')),
        title TEXT NOT NULL,
        fen TEXT NOT NULL,
        pgn TEXT
      );
      CREATE INDEX history_created ON history(created_at DESC);
      CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `,
  },
];

export const MAX_HISTORY = 200;

export class Database {
  private db: DatabaseSync;

  constructor(readonly file: string, migrations: Migration[] = MIGRATIONS) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.migrate(migrations);
  }

  get schemaVersion(): number {
    return (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  }

  private migrate(migrations: Migration[]): void {
    const current = this.schemaVersion;
    const latest = Math.max(0, ...migrations.map((m) => m.version));
    if (current > latest) {
      // Data written by a newer app version. Never downgrade or rewrite it; work read-only-compatibly.
      return;
    }
    for (const m of [...migrations].sort((a, b) => a.version - b.version)) {
      if (m.version <= current) continue;
      this.db.exec('BEGIN');
      try {
        this.db.exec(m.sql);
        this.db.exec(`PRAGMA user_version = ${m.version}`);
        this.db.exec('COMMIT');
      } catch (e) {
        this.db.exec('ROLLBACK');
        throw new Error(`Database migration ${m.version} failed: ${(e as Error).message}`, { cause: e });
      }
    }
  }

  addHistory(e: Omit<HistoryEntry, 'id' | 'createdAt'> & { createdAt?: string }): HistoryEntry {
    const createdAt = e.createdAt ?? new Date().toISOString();
    const r = this.db.prepare('INSERT INTO history (created_at, kind, title, fen, pgn) VALUES (?, ?, ?, ?, ?)')
      .run(createdAt, e.kind, e.title.slice(0, 120), e.fen, e.pgn ?? null);
    this.db.prepare('DELETE FROM history WHERE id NOT IN (SELECT id FROM history ORDER BY id DESC LIMIT ?)').run(MAX_HISTORY);
    return { id: Number(r.lastInsertRowid), createdAt, kind: e.kind, title: e.title.slice(0, 120), fen: e.fen, pgn: e.pgn ?? null };
  }

  listHistory(limit = 50): HistoryEntry[] {
    const rows = this.db.prepare('SELECT id, created_at, kind, title, fen, pgn FROM history ORDER BY id DESC LIMIT ?').all(limit) as Array<{ id: number; created_at: string; kind: HistoryEntry['kind']; title: string; fen: string; pgn: string | null }>;
    return rows.map((r) => ({ id: r.id, createdAt: r.created_at, kind: r.kind, title: r.title, fen: r.fen, pgn: r.pgn }));
  }

  getHistory(id: number): HistoryEntry | null {
    const r = this.db.prepare('SELECT id, created_at, kind, title, fen, pgn FROM history WHERE id = ?').get(id) as { id: number; created_at: string; kind: HistoryEntry['kind']; title: string; fen: string; pgn: string | null } | undefined;
    return r ? { id: r.id, createdAt: r.created_at, kind: r.kind, title: r.title, fen: r.fen, pgn: r.pgn } : null;
  }

  removeHistory(id: number): void { this.db.prepare('DELETE FROM history WHERE id = ?').run(id); }
  clearHistory(): void { this.db.exec('DELETE FROM history'); }

  getKv(key: string): string | null {
    const r = this.db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined;
    return r ? r.value : null;
  }
  setKv(key: string, value: string): void {
    this.db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  close(): void { this.db.close(); }
}
