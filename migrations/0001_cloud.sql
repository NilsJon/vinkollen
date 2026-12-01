CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reviews (generation INTEGER NOT NULL, id TEXT NOT NULL, article TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(generation,id));
CREATE INDEX IF NOT EXISTS reviews_article ON reviews(generation,article);
CREATE TABLE IF NOT EXISTS snapshots (store_id TEXT PRIMARY KEY, job_id TEXT NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS items (job_id TEXT NOT NULL, product_id TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(job_id,product_id));
CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, store_id TEXT NOT NULL, status TEXT NOT NULL, state TEXT NOT NULL, created_at INTEGER NOT NULL, lease_until INTEGER NOT NULL DEFAULT 0, token TEXT, error TEXT);
CREATE INDEX IF NOT EXISTS jobs_store ON jobs(store_id,created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS jobs_active_store ON jobs(store_id) WHERE status='running';
CREATE TABLE IF NOT EXISTS budget (day TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0);
