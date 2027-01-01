-- Additive because the two Workers share D1 and many ledger tables reference users.
-- A reserved number is invisible to other users until the owner proves possession.
ALTER TABLE users ADD COLUMN mobile TEXT
  CHECK(mobile IS NULL OR mobile GLOB '[6-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]');
ALTER TABLE users ADD COLUMN mobile_verified_at TEXT
  CHECK(mobile_verified_at IS NULL OR mobile IS NOT NULL);
CREATE UNIQUE INDEX users_mobile ON users(mobile);

-- Only one outstanding challenge per number. Resending replaces the challenge,
-- but keeps the incorrect-attempt budget. No plaintext codes or tickets.
CREATE TABLE otp_challenges (
  mobile TEXT PRIMARY KEY,
  challenge_id TEXT NOT NULL,
  code_mac TEXT,
  ticket_hash TEXT,
  sent_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  failures INTEGER NOT NULL DEFAULT 0,
  last_failure INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX otp_expiry ON otp_challenges(expires_at);
CREATE INDEX attempt_cleanup ON login_attempts(window_start);

-- Invalidate all pre-enrollment sessions on both sites. The OTP handler
-- issues a new session only after this update commits.
CREATE TRIGGER mobile_enrolled AFTER UPDATE OF mobile_verified_at ON users
WHEN OLD.mobile_verified_at IS NULL AND NEW.mobile_verified_at IS NOT NULL
BEGIN
  DELETE FROM sessions WHERE user_id=NEW.id;
END;
