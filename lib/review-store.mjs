import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { articleReference } from './match.mjs';
import { compactReview, reviewId, pageFingerprint, IMPORT_CONFIG } from './vinlocus.mjs';

export class IntegrityError extends Error {}

export class ReviewStore {
  constructor(filename) {
    if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
    this.db = new DatabaseSync(filename);
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS imports (
        id INTEGER PRIMARY KEY, status TEXT NOT NULL DEFAULT 'paused',
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        page_size INTEGER NOT NULL, next_page INTEGER NOT NULL DEFAULT 0,
        expected_total INTEGER, config TEXT NOT NULL, error TEXT
      );
      CREATE TABLE IF NOT EXISTS reviews (
        import_id INTEGER NOT NULL REFERENCES imports(id),
        id TEXT NOT NULL, article_number TEXT, payload TEXT NOT NULL,
        PRIMARY KEY (import_id, id)
      );
      CREATE INDEX IF NOT EXISTS reviews_by_article ON reviews(import_id, article_number);
      CREATE TABLE IF NOT EXISTS import_pages (
        import_id INTEGER NOT NULL REFERENCES imports(id),
        page_index INTEGER NOT NULL, fingerprint TEXT NOT NULL, count INTEGER NOT NULL,
        PRIMARY KEY(import_id, page_index)
      );
    `);
  }

  close() { this.db.close(); }
  latest() { return this.db.prepare('SELECT * FROM imports ORDER BY id DESC LIMIT 1').get() ?? null; }
  latestComplete() { return this.db.prepare("SELECT * FROM imports WHERE status = 'complete' ORDER BY id DESC LIMIT 1").get() ?? null; }
  get(id) { return this.db.prepare('SELECT * FROM imports WHERE id = ?').get(id); }
  create(pageSize) {
    const now = new Date().toISOString();
    const result = this.db.prepare('INSERT INTO imports(created_at, updated_at, page_size, config) VALUES(?,?,?,?)')
      .run(now, now, pageSize, JSON.stringify(IMPORT_CONFIG));
    return this.get(Number(result.lastInsertRowid));
  }
  page(id, index) {
    return this.db.prepare('SELECT * FROM import_pages WHERE import_id = ? AND page_index = ?').get(id, index);
  }
  setState(id, status, error = null) {
    this.db.prepare('UPDATE imports SET status = ?, error = ?, updated_at = ? WHERE id = ?')
      .run(status, error, new Date().toISOString(), id);
  }
  summary(id = this.latest()?.id) {
    if (!id) return null;
    const run = this.get(id);
    const counts = this.db.prepare(`SELECT COUNT(*) AS savedReviews,
      COALESCE(SUM(article_number IS NOT NULL), 0) AS numericReferences,
      COUNT(DISTINCT article_number) AS distinctArticles FROM reviews WHERE import_id = ?`).get(id);
    const { processedRecords } = this.db.prepare('SELECT COALESCE(SUM(count), 0) AS processedRecords FROM import_pages WHERE import_id = ?').get(id);
    return { id: run.id, status: run.status, savedPages: run.next_page,
      expectedTotal: run.expected_total, pageSize: run.page_size,
      nextOffset: run.next_page * run.page_size, ...counts, processedRecords,
      duplicateRecords: processedRecords - counts.savedReviews,
      updatedAt: run.updated_at, error: run.error };
  }

  savePage(id, index, data) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const run = this.get(id);
      if (run.next_page !== index || !['paused', 'running'].includes(run.status)) {
        throw new Error('Importens checkpoint ändrades av en annan körning. Starta om kommandot.');
      }
      if (run.expected_total !== null && run.expected_total !== data.total) {
        throw new IntegrityError('Vinlocus totalantal ändrades. Starta en ny import med --new.');
      }
      const expected = Math.max(0, Math.min(run.page_size, data.total - index * run.page_size));
      if (data.reviews.length !== expected) {
        throw new IntegrityError(`Sida ${index} gav ${data.reviews.length} poster; förväntade ${expected}. Importen stoppades.`);
      }
      const ids = data.reviews.map(reviewId);
      // The source can expose one review twice with different image records.
      // Preserve its page fingerprint/count but store the rating only once.
      const exists = this.db.prepare('SELECT 1 FROM reviews WHERE import_id = ? AND id = ?');
      if (ids.some(key => exists.get(id, key))) {
        throw new IntegrityError(`Överlappande eller upprepad sida ${index}. Importen stoppades.`);
      }
      const insert = this.db.prepare('INSERT OR IGNORE INTO reviews(import_id, id, article_number, payload) VALUES(?,?,?,?)');
      data.reviews.forEach((r, position) => insert.run(id, ids[position], articleReference(r), JSON.stringify(compactReview(r))));
      this.db.prepare('INSERT INTO import_pages(import_id, page_index, fingerprint, count) VALUES(?,?,?,?)')
        .run(id, index, pageFingerprint(data.reviews), data.reviews.length);
      this.db.prepare("UPDATE imports SET expected_total = ?, next_page = ?, updated_at = ?, status = 'running', error = NULL WHERE id = ?")
        .run(data.total, index + 1, new Date().toISOString(), id);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return this.get(id);
  }

  // Consumers must opt into a partial import explicitly; default is a completed generation.
  findByArticles(numbers, { importId } = {}) {
    const id = importId ?? this.db.prepare("SELECT id FROM imports WHERE status = 'complete' ORDER BY id DESC LIMIT 1").get()?.id;
    if (!id) return [];
    const lookup = this.db.prepare('SELECT payload FROM reviews WHERE import_id = ? AND article_number = ?');
    const results = new Map();
    for (const number of new Set(numbers)) {
      for (const row of lookup.all(id, number)) {
        const review = JSON.parse(row.payload);
        results.set(reviewId(review), review);
      }
    }
    return [...results.values()];
  }
}
