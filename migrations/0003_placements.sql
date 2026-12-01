CREATE TABLE IF NOT EXISTS placements (
  store_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  PRIMARY KEY (store_id, product_id)
);
