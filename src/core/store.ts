import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import type { Commitment, Direction, Draft, Found, Source, Status } from './types'

const norm = (s: string): string => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
const key = (d: Draft): string => [d.direction, norm(d.action), norm(d.person), d.dueAt ?? ''].join('|')

export class Store {
  private db: DatabaseSync

  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS commitments (
        id TEXT PRIMARY KEY, dedupe TEXT NOT NULL, direction TEXT NOT NULL, action TEXT NOT NULL,
        person TEXT NOT NULL, due_at TEXT, quote TEXT NOT NULL, source TEXT NOT NULL, app TEXT NOT NULL,
        status TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS one_pending ON commitments(dedupe) WHERE status = 'pending';
      CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
    `)
  }

  /** Returns false when the same promise is already pending. */
  add(d: Found): boolean {
    const r = this.db
      .prepare(`INSERT INTO commitments VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?) ON CONFLICT DO NOTHING`)
      .run(randomUUID(), key(d), d.direction, d.action, d.person, d.dueAt, d.quote, d.source, d.app, new Date().toISOString())
    return Number(r.changes) === 1
  }

  list(): Commitment[] {
    return this.db
      .prepare('SELECT * FROM commitments ORDER BY due_at IS NULL, due_at, created_at')
      .all()
      .map((r) => ({
        id: String(r.id),
        direction: r.direction as Direction,
        action: String(r.action),
        person: String(r.person),
        dueAt: r.due_at === null ? null : String(r.due_at),
        quote: String(r.quote),
        source: r.source as Source,
        app: String(r.app),
        status: r.status as Status,
        createdAt: String(r.created_at)
      }))
  }

  setStatus(id: string, status: Status): void {
    this.db.prepare('UPDATE OR IGNORE commitments SET status = ? WHERE id = ?').run(status, id)
  }

  remove(id: string): void {
    this.db.prepare('DELETE FROM commitments WHERE id = ?').run(id)
  }

  setting(name: string): string | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE name = ?').get(name)
    return row ? String(row.value) : null
  }

  setSetting(name: string, value: string | null): void {
    if (value === null) this.db.prepare('DELETE FROM settings WHERE name = ?').run(name)
    else this.db.prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value').run(name, value)
  }

  close(): void {
    this.db.close()
  }
}
