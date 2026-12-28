import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import type { Schedule, Stage } from './reminders'
import type { Commitment, Direction, Draft, Edit, Found, Proof, SavedDraft, Source, Status } from './types'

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
    const { user_version: version } = this.db.prepare('PRAGMA user_version').get() as { user_version: number }
    if (version < 1) {
      this.db.exec(`
        BEGIN;
        ALTER TABLE commitments ADD COLUMN reminded TEXT NOT NULL DEFAULT '';
        ALTER TABLE commitments ADD COLUMN snoozed_until TEXT;
        PRAGMA user_version = 1;
        COMMIT;
      `)
    }
    if (version < 2) {
      this.db.exec(`
        BEGIN;
        ALTER TABLE commitments ADD COLUMN context TEXT NOT NULL DEFAULT '';
        ALTER TABLE commitments ADD COLUMN place TEXT NOT NULL DEFAULT '';
        PRAGMA user_version = 2;
        COMMIT;
      `)
    }
    if (version < 3) {
      this.db.exec(`
        BEGIN;
        ALTER TABLE commitments ADD COLUMN proof TEXT;
        PRAGMA user_version = 3;
        COMMIT;
      `)
    }
    if (version < 4) {
      this.db.exec(`
        BEGIN;
        ALTER TABLE commitments ADD COLUMN draft TEXT;
        PRAGMA user_version = 4;
        COMMIT;
      `)
    }
    if (version < 5) {
      this.db.exec(`
        BEGIN;
        ALTER TABLE commitments ADD COLUMN reminder_sent_at TEXT;
        PRAGMA user_version = 5;
        COMMIT;
      `)
    }
  }

  /** Returns false when the same promise is already pending. */
  add(d: Found, offered?: Found): boolean {
    // Desktop chat transcripts stay in memory, even after the user remembers the task.
    if (d.needsDirection) return false
    const confirmedName = offered?.source === 'discord' && offered.needsDirection && d.source === 'discord' &&
      d.quote === offered.quote && d.direction === 'mine' && d.needsDirection === false ? offered.discordAuthor : undefined
    if (d.source === 'whatsapp' || d.source === 'instagram' || d.source === 'linkedin' || d.source === 'discord' || d.source === 'gmail') d = { ...d, quote: '', context: '' }
    const r = this.db
      .prepare(`INSERT INTO commitments (id, dedupe, direction, action, person, due_at, quote, source, app, status, created_at, context, place) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?) ON CONFLICT DO NOTHING`)
      .run(randomUUID(), key(d), d.direction, d.action, d.person, d.dueAt, d.quote, d.source, d.app, new Date().toISOString(), d.context, d.place)
    const saved = Number(r.changes) === 1
    // Only a confirmed choice on the original private-chat card can teach a name.
    if (saved && confirmedName) this.setSetting('discord.name', confirmedName)
    return saved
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
        context: String(r.context),
        place: String(r.place),
        source: r.source as Source,
        app: String(r.app),
        status: r.status as Status,
        proof: r.proof ? (JSON.parse(String(r.proof)) as Proof) : null,
        reminderSentAt: r.reminder_sent_at ? String(r.reminder_sent_at) : null,
        draft: r.draft ? (JSON.parse(String(r.draft)) as SavedDraft) : null,
        createdAt: String(r.created_at)
      }))
  }

  setStatus(id: string, status: Status): void {
    // Proof belongs to one sending. A promise that is opened again needs new proof.
    this.db.prepare('UPDATE OR IGNORE commitments SET status = ?, proof = NULL, draft = NULL WHERE id = ?').run(status, id)
  }

  /** Marks a promise as done because Gmail shows the sent email. */
  finish(id: string, proof: Proof): void {
    this.db.prepare("UPDATE commitments SET status = 'done', proof = ?, draft = NULL WHERE id = ? AND direction = 'mine'").run(JSON.stringify(proof), id)
  }

  /** An email to the person who owes us something does not fulfil their promise. */
  recordReminder(id: string, at: string): void {
    this.db.prepare("UPDATE commitments SET reminder_sent_at = ?, draft = NULL WHERE id = ? AND direction = 'waiting' AND status = 'pending'").run(at, id)
  }

  /** Remembers the Gmail draft of a promise. The promise stays open, because nothing is sent yet. */
  setDraft(id: string, draft: SavedDraft | null): void {
    this.db.prepare('UPDATE commitments SET draft = ? WHERE id = ?').run(draft && JSON.stringify(draft), id)
  }

  /** Returns false when the change would copy another pending promise. */
  update(id: string, e: Edit): boolean {
    const old = this.list().find((c) => c.id === id)
    if (!old) return false
    const r = this.db
      .prepare('UPDATE OR IGNORE commitments SET action = ?, person = ?, due_at = ?, dedupe = ? WHERE id = ?')
      .run(e.action, e.person, e.dueAt, key({ ...old, ...e }), id)
    // A new deadline starts its reminders again.
    if (Number(r.changes) && e.dueAt !== old.dueAt) this.setSchedule(id, { reminded: '', snoozedUntil: null })
    return Number(r.changes) === 1
  }

  schedule(id: string): Schedule {
    const r = this.db.prepare('SELECT reminded, snoozed_until FROM commitments WHERE id = ?').get(id)
    return { reminded: (r?.reminded ?? '') as Stage | '', snoozedUntil: r?.snoozed_until ? String(r.snoozed_until) : null }
  }

  setSchedule(id: string, s: Schedule): void {
    this.db.prepare('UPDATE commitments SET reminded = ?, snoozed_until = ? WHERE id = ?').run(s.reminded, s.snoozedUntil, id)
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
