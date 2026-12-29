-- Keep the original site's ledger columns unchanged. Deletion releases the reference.
CREATE TABLE payment_references (
  user_id INTEGER NOT NULL REFERENCES users(id),
  reference TEXT NOT NULL COLLATE NOCASE CHECK(length(reference) BETWEEN 6 AND 64),
  movement_id TEXT UNIQUE REFERENCES transactions(id) ON DELETE CASCADE,
  collection_id TEXT UNIQUE REFERENCES loan_collections(id) ON DELETE CASCADE,
  investment_id TEXT UNIQUE REFERENCES investment_entries(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, reference),
  CHECK ((movement_id IS NOT NULL) + (collection_id IS NOT NULL) + (investment_id IS NOT NULL) = 1)
);
