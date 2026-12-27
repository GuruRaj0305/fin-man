-- Existing cards retain their individual limits. Linked cards use the
-- group's limit until detached, without changing any transaction rows.
CREATE TABLE card_limits (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  credit_limit INTEGER NOT NULL CHECK(typeof(credit_limit)='integer' AND credit_limit>0),
  created_at TEXT NOT NULL
);
CREATE INDEX card_limits_owner ON card_limits(user_id);
ALTER TABLE credit_cards ADD COLUMN limit_id TEXT REFERENCES card_limits(id) ON DELETE SET NULL;
CREATE INDEX credit_cards_by_limit ON credit_cards(limit_id);

CREATE TRIGGER card_limit_owner BEFORE UPDATE OF user_id ON card_limits
WHEN NEW.user_id <> OLD.user_id
BEGIN
  SELECT RAISE(ABORT,'card limit ownership conflict');
END;

CREATE TRIGGER credit_cards_limit_insert BEFORE INSERT ON credit_cards
WHEN NEW.limit_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM accounts a JOIN card_limits l ON l.user_id=a.user_id
  WHERE a.id=NEW.id AND l.id=NEW.limit_id
)
BEGIN
  SELECT RAISE(ABORT,'card limit ownership conflict');
END;

CREATE TRIGGER credit_cards_limit_update BEFORE UPDATE OF id,limit_id ON credit_cards
WHEN NEW.limit_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM accounts a JOIN card_limits l ON l.user_id=a.user_id
  WHERE a.id=NEW.id AND l.id=NEW.limit_id
)
BEGIN
  SELECT RAISE(ABORT,'card limit ownership conflict');
END;

-- A concurrent group edit must not silently take a card from another group.
CREATE TRIGGER credit_cards_limit_conflict BEFORE UPDATE OF limit_id ON credit_cards
WHEN OLD.limit_id IS NOT NULL AND NEW.limit_id IS NOT NULL AND OLD.limit_id <> NEW.limit_id
BEGIN
  SELECT RAISE(ABORT,'card limit membership conflict');
END;
