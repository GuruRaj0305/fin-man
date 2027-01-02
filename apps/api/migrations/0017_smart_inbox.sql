-- Smart Activity is private to a user and currency and separate from ledger backups.
CREATE TABLE activity_inboxes (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  currency TEXT NOT NULL,
  revision INTEGER NOT NULL,
  learning INTEGER NOT NULL CHECK (learning IN (0,1)),
  PRIMARY KEY (user_id,currency)
);

-- Every mutation starts with a versioned upsert in the same D1 batch as
-- draft, match and ledger writes. Reject stale devices before any write commits.
CREATE TRIGGER guard_activity_inbox BEFORE INSERT ON activity_inboxes
WHEN NEW.currency IS NOT (SELECT currency FROM users WHERE id=NEW.user_id)
  OR NEW.revision != 1 + COALESCE((SELECT revision FROM activity_inboxes
    WHERE user_id=NEW.user_id AND currency=NEW.currency),0)
BEGIN
  SELECT RAISE(ABORT,'activity inbox changed');
END;

CREATE TABLE activity_drafts (
  user_id INTEGER NOT NULL,
  currency TEXT NOT NULL,
  id TEXT NOT NULL,
  position INTEGER NOT NULL,
  draft TEXT NOT NULL CHECK(json_valid(draft)),
  PRIMARY KEY (user_id,currency,id),
  FOREIGN KEY (user_id,currency) REFERENCES activity_inboxes(user_id,currency) ON DELETE CASCADE
);
CREATE TABLE activity_matches (
  user_id INTEGER NOT NULL,
  currency TEXT NOT NULL,
  match_key TEXT NOT NULL,
  target_id TEXT NOT NULL,
  PRIMARY KEY (user_id,currency,match_key),
  FOREIGN KEY (user_id,currency) REFERENCES activity_inboxes(user_id,currency) ON DELETE CASCADE
);
