-- Keep account metadata separate so existing clients can still read and edit accounts.
CREATE TABLE account_endings (
  account_id TEXT PRIMARY KEY NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  last_four TEXT NOT NULL CHECK (length(last_four) = 4 AND last_four GLOB '[0-9][0-9][0-9][0-9]')
);
-- A change made by an older client must not leave a bank identifier on a cash wallet.
CREATE TRIGGER clear_bank_ending AFTER UPDATE OF type ON accounts
WHEN OLD.type IN ('bank','savings') AND NEW.type NOT IN ('bank','savings')
BEGIN
  DELETE FROM account_endings WHERE account_id=NEW.id;
END;
