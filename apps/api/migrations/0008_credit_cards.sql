-- Extend the existing ledger without rebuilding the two parent tables and
-- their foreign keys. Each extension inherits ownership from its parent.
CREATE TABLE credit_cards (
  id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  credit_limit INTEGER NOT NULL CHECK(typeof(credit_limit)='integer' AND credit_limit>0),
  statement_day INTEGER NOT NULL CHECK(statement_day BETWEEN 1 AND 31),
  due_day INTEGER NOT NULL CHECK(due_day BETWEEN 1 AND 31),
  opening_date TEXT NOT NULL,
  last_four TEXT NOT NULL DEFAULT '' CHECK(last_four='' OR last_four GLOB '[0-9][0-9][0-9][0-9]')
);
CREATE TABLE card_refunds (
  id TEXT PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE
);
