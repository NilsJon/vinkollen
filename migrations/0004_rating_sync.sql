CREATE INDEX IF NOT EXISTS reviews_source ON reviews(generation,json_extract(payload,'$.wineBottleUrl'));
CREATE INDEX IF NOT EXISTS items_number ON items(json_extract(payload,'$.number'));
CREATE INDEX IF NOT EXISTS items_short_number ON items(json_extract(payload,'$.shortNumber'));
CREATE TABLE IF NOT EXISTS rating_sync (
 id INTEGER PRIMARY KEY CHECK(id=1), status TEXT NOT NULL DEFAULT 'idle',
 state TEXT NOT NULL DEFAULT '{}', next_run INTEGER NOT NULL DEFAULT 0,
 watermark TEXT, last_success TEXT, lease_until INTEGER NOT NULL DEFAULT 0,
 token TEXT, error TEXT
);
INSERT OR IGNORE INTO rating_sync(id) VALUES(1);
CREATE TABLE IF NOT EXISTS rating_sync_pending (
 run TEXT NOT NULL, path TEXT NOT NULL, article TEXT NOT NULL,
 payload TEXT NOT NULL, is_new INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(run,path)
);
CREATE INDEX IF NOT EXISTS rating_sync_pending_article ON rating_sync_pending(run,is_new,article);
CREATE TABLE IF NOT EXISTS rating_sync_items (
 run TEXT NOT NULL, job_id TEXT NOT NULL, product_id TEXT NOT NULL,
 PRIMARY KEY(run,job_id,product_id)
);
