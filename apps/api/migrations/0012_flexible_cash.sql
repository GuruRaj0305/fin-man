-- Existing wallets retain their opening balance and complete balance history.
ALTER TABLE accounts ADD COLUMN flexible_cash INTEGER NOT NULL DEFAULT 0
  CHECK(flexible_cash=0 OR (flexible_cash=1 AND type='cash'));

-- Missing cash is distinct from a purchase. It has no expense category.
CREATE TABLE cash_losses (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount>0),
  date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX cash_losses_wallet ON cash_losses(user_id, account_id, date);
CREATE TRIGGER cash_loss_insert BEFORE INSERT ON cash_losses
WHEN NOT EXISTS (SELECT 1 FROM accounts WHERE id=NEW.account_id AND user_id=NEW.user_id AND type='cash')
 OR EXISTS (SELECT 1 FROM cash_losses WHERE id=NEW.id AND user_id<>NEW.user_id)
BEGIN SELECT RAISE(ABORT,'invalid cash wallet'); END;
CREATE TRIGGER cash_loss_update BEFORE UPDATE ON cash_losses
WHEN NEW.id<>OLD.id OR NEW.user_id<>OLD.user_id OR NOT EXISTS (
  SELECT 1 FROM accounts WHERE id=NEW.account_id AND user_id=NEW.user_id AND type='cash'
)
BEGIN SELECT RAISE(ABORT,'invalid cash wallet'); END;
CREATE TRIGGER cash_loss_wallet BEFORE UPDATE OF type ON accounts
WHEN NEW.type<>'cash' AND EXISTS(SELECT 1 FROM cash_losses WHERE account_id=OLD.id)
BEGIN SELECT RAISE(ABORT,'cash wallet in use'); END;
