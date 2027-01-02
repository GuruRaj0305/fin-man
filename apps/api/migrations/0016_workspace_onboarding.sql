-- Existing workspaces keep their normal landing page. Only new registrations
-- opt into the initial questions. Preferences stay outside financial backups.
ALTER TABLE users ADD COLUMN onboarding TEXT
  CHECK(onboarding IS NULL OR json_valid(onboarding));

-- Saving an account and finishing that step must succeed together, including
-- when the browser closes immediately after saving or another device adds it.
CREATE TRIGGER onboarding_first_account AFTER INSERT ON accounts
BEGIN
  UPDATE users SET onboarding=json_set(onboarding,'$.stage','guide')
    WHERE id=NEW.user_id AND json_extract(onboarding,'$.stage') IN ('interests','account');
END;
