-- Owner-only loan records. No account or identity is created for the counterparty.
CREATE TABLE private_loans (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  direction TEXT NOT NULL CHECK(direction IN ('lend','borrow')),
  counterparty_name TEXT NOT NULL,
  counterparty_kind TEXT NOT NULL CHECK(counterparty_kind IN ('person','business')),
  contact TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 1000000000000),
  currency TEXT NOT NULL,
  funding TEXT NOT NULL CHECK(funding IN ('payment','opening')),
  account_id TEXT REFERENCES accounts(id) ON DELETE RESTRICT,
  date TEXT NOT NULL,
  due_date TEXT,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK(status IN ('accepted','reversed')),
  created_at TEXT NOT NULL,
  CHECK((funding='payment' AND account_id IS NOT NULL) OR (funding='opening' AND account_id IS NULL)),
  CHECK(due_date IS NULL OR due_date>=date)
);
CREATE INDEX private_loans_owner ON private_loans(user_id,created_at);
CREATE TABLE private_repayments (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  loan_id TEXT NOT NULL REFERENCES private_loans(id) ON DELETE RESTRICT,
  amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 1000000000000),
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  reversed INTEGER NOT NULL DEFAULT 0 CHECK(reversed IN (0,1)),
  created_at TEXT NOT NULL
);
CREATE INDEX private_repayments_loan ON private_repayments(loan_id,created_at,id);
CREATE TABLE private_corrections (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  loan_id TEXT NOT NULL REFERENCES private_loans(id) ON DELETE RESTRICT,
  repayment_id TEXT REFERENCES private_repayments(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX private_corrections_event ON private_corrections(loan_id,COALESCE(repayment_id,''));
CREATE TRIGGER private_loan_insert_guard BEFORE INSERT ON private_loans BEGIN
  SELECT CASE WHEN NEW.status<>'accepted'
    OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND currency=NEW.currency)
    OR (NEW.account_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.account_id AND user_id=NEW.user_id AND currency=NEW.currency AND type IN ('bank','savings','cash')))
    THEN RAISE(ABORT,'private loan account or currency is unavailable') END;
END;
CREATE TRIGGER private_loan_update_guard BEFORE UPDATE ON private_loans BEGIN
  SELECT CASE WHEN NEW.id<>OLD.id OR NEW.user_id<>OLD.user_id OR NEW.direction<>OLD.direction
    OR NEW.counterparty_name<>OLD.counterparty_name OR NEW.counterparty_kind<>OLD.counterparty_kind
    OR NEW.contact<>OLD.contact OR NEW.amount<>OLD.amount OR NEW.currency<>OLD.currency OR NEW.funding<>OLD.funding
    OR NEW.account_id IS NOT OLD.account_id OR NEW.date<>OLD.date OR NEW.due_date IS NOT OLD.due_date
    OR NEW.note<>OLD.note OR NEW.created_at<>OLD.created_at OR OLD.status<>'accepted' OR NEW.status<>'reversed'
    OR NOT EXISTS(SELECT 1 FROM private_corrections WHERE loan_id=OLD.id AND repayment_id IS NULL)
    THEN RAISE(ABORT,'private loan history is immutable; use a correction') END;
END;
CREATE TRIGGER private_repayment_insert_guard BEFORE INSERT ON private_repayments BEGIN
  SELECT CASE WHEN NEW.reversed<>0 OR NOT EXISTS(
    SELECT 1 FROM private_loans l WHERE l.id=NEW.loan_id AND l.user_id=NEW.user_id AND l.status='accepted'
      AND NEW.amount<=l.amount-COALESCE((SELECT SUM(amount) FROM private_repayments WHERE loan_id=l.id AND reversed=0),0)
      AND NEW.date>=COALESCE((SELECT MAX(date) FROM private_repayments WHERE loan_id=l.id AND reversed=0),l.date)
      AND NEW.created_at>l.created_at
      AND NEW.created_at>COALESCE((SELECT MAX(created_at) FROM private_repayments WHERE loan_id=l.id),'')
      AND NEW.created_at>COALESCE((SELECT MAX(created_at) FROM private_corrections WHERE loan_id=l.id),'')
      AND EXISTS(SELECT 1 FROM accounts WHERE id=NEW.account_id AND user_id=l.user_id AND currency=l.currency AND type IN ('bank','savings','cash'))
  ) THEN RAISE(ABORT,'private repayment conflicts with the outstanding balance, account or chronology') END;
END;
CREATE TRIGGER private_repayment_update_guard BEFORE UPDATE ON private_repayments BEGIN
  SELECT CASE WHEN NEW.id<>OLD.id OR NEW.user_id<>OLD.user_id OR NEW.loan_id<>OLD.loan_id OR NEW.amount<>OLD.amount
    OR NEW.account_id<>OLD.account_id OR NEW.date<>OLD.date OR NEW.note<>OLD.note OR NEW.created_at<>OLD.created_at
    OR OLD.reversed<>0 OR NEW.reversed<>1 OR NOT EXISTS(SELECT 1 FROM private_corrections WHERE repayment_id=OLD.id)
    THEN RAISE(ABORT,'private repayment history is immutable; use a correction') END;
END;
CREATE TRIGGER private_correction_insert_guard BEFORE INSERT ON private_corrections BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM private_loans l WHERE l.id=NEW.loan_id AND l.user_id=NEW.user_id AND l.status='accepted'
      AND NEW.created_at>l.created_at
      AND NEW.created_at>COALESCE((SELECT MAX(created_at) FROM private_repayments WHERE loan_id=l.id),'')
      AND NEW.created_at>COALESCE((SELECT MAX(created_at) FROM private_corrections WHERE loan_id=l.id),''))
    OR (NEW.repayment_id IS NULL AND EXISTS(SELECT 1 FROM private_repayments WHERE loan_id=NEW.loan_id AND reversed=0))
    OR (NEW.repayment_id IS NOT NULL AND NEW.repayment_id IS NOT (SELECT id FROM private_repayments WHERE loan_id=NEW.loan_id AND reversed=0 ORDER BY created_at DESC,id DESC LIMIT 1))
    THEN RAISE(ABORT,'private correction must undo the latest repayment first') END;
END;
CREATE TRIGGER private_correction_inserted AFTER INSERT ON private_corrections BEGIN
  UPDATE private_repayments SET reversed=1 WHERE id=NEW.repayment_id;
  UPDATE private_loans SET status='reversed' WHERE id=NEW.loan_id AND NEW.repayment_id IS NULL;
END;
CREATE TRIGGER private_loan_no_delete BEFORE DELETE ON private_loans BEGIN
  SELECT RAISE(ABORT,'private loan history is immutable; use a correction');
END;
CREATE TRIGGER private_repayment_no_delete BEFORE DELETE ON private_repayments BEGIN
  SELECT RAISE(ABORT,'private repayment history is immutable; use a correction');
END;
CREATE TRIGGER private_correction_no_update BEFORE UPDATE ON private_corrections BEGIN
  SELECT RAISE(ABORT,'private correction history is immutable');
END;
CREATE TRIGGER private_correction_no_delete BEFORE DELETE ON private_corrections BEGIN
  SELECT RAISE(ABORT,'private correction history is immutable');
END;
CREATE TRIGGER private_currency_guard BEFORE UPDATE OF currency ON users WHEN NEW.currency<>OLD.currency BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM private_loans WHERE user_id=OLD.id)
    THEN RAISE(ABORT,'private loan currency is locked by loan history') END;
END;
CREATE TRIGGER private_account_guard BEFORE UPDATE OF type,currency ON accounts WHEN NEW.type<>OLD.type OR NEW.currency<>OLD.currency BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM private_loans WHERE account_id=OLD.id)
    OR EXISTS(SELECT 1 FROM private_repayments WHERE account_id=OLD.id)
    THEN RAISE(ABORT,'private loan account type and currency are locked') END;
END;
CREATE TRIGGER private_loans_revision_insert AFTER INSERT ON private_loans BEGIN
  INSERT INTO social_revisions(user_id,version) VALUES(NEW.user_id,1) ON CONFLICT(user_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER private_loans_revision_update AFTER UPDATE ON private_loans BEGIN
  INSERT INTO social_revisions(user_id,version) VALUES(NEW.user_id,1) ON CONFLICT(user_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER private_repayments_revision_insert AFTER INSERT ON private_repayments BEGIN
  INSERT INTO social_revisions(user_id,version) VALUES(NEW.user_id,1) ON CONFLICT(user_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER private_repayments_revision_update AFTER UPDATE ON private_repayments BEGIN
  INSERT INTO social_revisions(user_id,version) VALUES(NEW.user_id,1) ON CONFLICT(user_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER private_corrections_revision_insert AFTER INSERT ON private_corrections BEGIN
  INSERT INTO social_revisions(user_id,version) VALUES(NEW.user_id,1) ON CONFLICT(user_id) DO UPDATE SET version=version+1;
END;
