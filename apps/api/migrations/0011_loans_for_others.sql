-- The user still owes their lender. Incoming instalments have their own
-- history because the dates, accounts and amounts need not match payments.
ALTER TABLE accounts ADD COLUMN on_behalf_of TEXT
  CHECK(on_behalf_of IS NULL OR (type='loan' AND length(trim(on_behalf_of)) BETWEEN 1 AND 120));

-- Deferred references allow an atomic restore with accounts in any order.
ALTER TABLE accounts ADD COLUMN proceeds_account_id TEXT REFERENCES accounts(id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE accounts ADD COLUMN sent_account_id TEXT REFERENCES accounts(id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE accounts ADD COLUMN sent_date TEXT;

CREATE TABLE loan_collections (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL CHECK(user_id>0),
  loan_id TEXT NOT NULL REFERENCES accounts(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  kind TEXT NOT NULL CHECK(kind IN ('received','returned')),
  date TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount>0),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX loan_collections_history ON loan_collections(user_id,loan_id,date);

CREATE TRIGGER loan_collections_guard BEFORE INSERT ON loan_collections
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM accounts l JOIN accounts a ON a.id=NEW.account_id
    WHERE l.id=NEW.loan_id AND l.user_id=NEW.user_id AND a.user_id=NEW.user_id
      AND l.type='loan' AND l.on_behalf_of IS NOT NULL
      AND a.type IN ('cash','bank','savings','investment') AND a.currency=l.currency
      AND NOT EXISTS (SELECT 1 FROM credit_cards c WHERE c.id=a.id)
      AND NEW.date>=COALESCE(l.sent_date,l.balance_date,l.start_date)
  ) OR EXISTS(SELECT 1 FROM loan_collections WHERE id=NEW.id AND user_id<>NEW.user_id)
  THEN RAISE(ABORT,'invalid loan collection') END;
END;

CREATE TRIGGER loan_collections_owner BEFORE UPDATE ON loan_collections
WHEN OLD.id<>NEW.id OR OLD.user_id<>NEW.user_id OR OLD.loan_id<>NEW.loan_id
  OR NOT EXISTS (SELECT 1 FROM accounts WHERE id=NEW.account_id AND user_id=NEW.user_id)
BEGIN SELECT RAISE(ABORT,'invalid loan collection owner'); END;

CREATE TRIGGER loan_collections_retain_plan BEFORE UPDATE OF type,on_behalf_of ON accounts
WHEN (NEW.type<>'loan' OR NEW.on_behalf_of IS NULL)
  AND EXISTS (SELECT 1 FROM loan_collections WHERE loan_id=OLD.id)
BEGIN SELECT RAISE(ABORT,'remove loan collections first'); END;

-- The lender plan stays private. Only the explicitly agreed all-in amount,
-- funded amount, date and shared note go to the other participant.
ALTER TABLE personal_loans ADD COLUMN plan_id TEXT;
ALTER TABLE personal_loans ADD COLUMN disbursed INTEGER CHECK(disbursed BETWEEN 0 AND amount);
CREATE UNIQUE INDEX one_live_plan_agreement ON personal_loans(plan_id)
  WHERE plan_id IS NOT NULL AND status IN ('pending','accepted');

CREATE TRIGGER plan_account_retain BEFORE DELETE ON accounts
WHEN EXISTS(SELECT 1 FROM personal_loans WHERE plan_id=OLD.id AND status IN ('pending','accepted'))
BEGIN SELECT RAISE(ABORT,'personal loan plan still in use'); END;
CREATE TRIGGER plan_account_lock BEFORE UPDATE ON accounts
WHEN EXISTS(SELECT 1 FROM personal_loans WHERE plan_id=OLD.id AND status IN ('pending','accepted'))
 AND (OLD.on_behalf_of IS NOT NEW.on_behalf_of OR OLD.principal IS NOT NEW.principal
   OR OLD.financed_fee<>NEW.financed_fee OR OLD.start_date IS NOT NEW.start_date
   OR OLD.balance_date IS NOT NEW.balance_date OR OLD.opening_paid<>NEW.opening_paid
   OR OLD.proceeds_account_id IS NOT NEW.proceeds_account_id OR OLD.sent_account_id IS NOT NEW.sent_account_id
   OR OLD.sent_date IS NOT NEW.sent_date OR OLD.currency<>NEW.currency OR OLD.type<>NEW.type)
BEGIN SELECT RAISE(ABORT,'personal loan plan is linked'); END;
CREATE TRIGGER plan_currency_guard BEFORE UPDATE OF currency ON users
WHEN NEW.currency<>OLD.currency AND EXISTS(SELECT 1 FROM personal_loans WHERE plan_id IS NOT NULL
  AND status='accepted' AND OLD.id IN (lender_id,borrower_id))
BEGIN SELECT RAISE(ABORT,'personal loan currency is locked'); END;
CREATE TRIGGER private_collection_guard BEFORE INSERT ON loan_collections
WHEN EXISTS(SELECT 1 FROM personal_loans WHERE plan_id=NEW.loan_id AND status IN ('pending','accepted'))
BEGIN SELECT RAISE(ABORT,'personal loan uses confirmed repayments'); END;

DROP TRIGGER personal_loan_insert_guard;
DROP TRIGGER personal_loan_update_guard;
DROP TRIGGER personal_loan_accepted;
CREATE TRIGGER personal_loan_insert_guard BEFORE INSERT ON personal_loans WHEN NEW.plan_id IS NULL BEGIN
  SELECT CASE WHEN NEW.status<>'pending' OR NOT EXISTS (
    SELECT 1 FROM connections c WHERE c.id=NEW.connection_id AND c.status='accepted'
      AND ((c.requester_id=NEW.lender_id AND c.recipient_id=NEW.borrower_id) OR (c.requester_id=NEW.borrower_id AND c.recipient_id=NEW.lender_id))
  ) THEN RAISE(ABORT,'personal loan requires an accepted connection') END;
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.lender_id AND currency=NEW.currency)
    OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.borrower_id AND currency=NEW.currency)
    THEN RAISE(ABORT,'personal loan currency mismatch') END;
  SELECT CASE WHEN (NEW.creator_id=NEW.lender_id AND (NEW.borrower_account_id IS NOT NULL OR NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.lender_account_id AND user_id=NEW.lender_id AND type IN ('bank','savings','cash') AND archived=0 AND currency=NEW.currency)))
    OR (NEW.creator_id=NEW.borrower_id AND (NEW.lender_account_id IS NOT NULL OR NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.borrower_account_id AND user_id=NEW.borrower_id AND type IN ('bank','savings','cash') AND archived=0 AND currency=NEW.currency)))
    THEN RAISE(ABORT,'personal loan account is unavailable') END;
END;
CREATE TRIGGER personal_loan_update_guard BEFORE UPDATE ON personal_loans BEGIN
  SELECT CASE WHEN NEW.plan_id IS NOT OLD.plan_id OR NEW.disbursed IS NOT OLD.disbursed OR NEW.id<>OLD.id OR NEW.connection_id<>OLD.connection_id OR NEW.creator_id<>OLD.creator_id
    OR NEW.lender_id<>OLD.lender_id OR NEW.borrower_id<>OLD.borrower_id OR NEW.amount<>OLD.amount
    OR NEW.currency<>OLD.currency OR NEW.date<>OLD.date OR NEW.due_date IS NOT OLD.due_date OR NEW.note<>OLD.note
    OR NEW.created_at<>OLD.created_at
    OR NOT ((OLD.status='pending' AND NEW.status IN ('accepted','rejected','cancelled'))
      OR (OLD.status='accepted' AND NEW.status='reversed' AND EXISTS(SELECT 1 FROM personal_reversals WHERE loan_id=OLD.id AND repayment_id IS NULL AND status='accepted')))
    THEN RAISE(ABORT,'personal loan has already been resolved or terms changed') END;
  SELECT CASE WHEN NEW.status='accepted' AND (
    NOT EXISTS(SELECT 1 FROM connections WHERE id=NEW.connection_id AND status='accepted')
    OR (NEW.plan_id IS NULL AND NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.lender_account_id AND user_id=NEW.lender_id AND type IN ('bank','savings','cash') AND archived=0 AND currency=NEW.currency))
    OR (NEW.plan_id IS NOT NULL AND NEW.lender_account_id IS NOT NULL)
    OR ((NEW.plan_id IS NULL OR NEW.borrower_account_id IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.borrower_account_id AND user_id=NEW.borrower_id AND type IN ('bank','savings','cash') AND archived=0 AND currency=NEW.currency))
    OR (OLD.lender_account_id IS NOT NULL AND NEW.lender_account_id<>OLD.lender_account_id)
    OR (OLD.borrower_account_id IS NOT NULL AND NEW.borrower_account_id<>OLD.borrower_account_id)
  ) THEN RAISE(ABORT,'personal loan account or connection is unavailable') END;
END;
CREATE TRIGGER personal_loan_accepted AFTER UPDATE OF status ON personal_loans WHEN NEW.status='accepted' AND NEW.plan_id IS NULL BEGIN
  INSERT INTO personal_loan_entries VALUES('pl_l_'||NEW.id||'_'||NEW.lender_id,NEW.lender_id,NEW.lender_account_id,NEW.id,'loan',NEW.id,'loan_lent',NEW.amount,NEW.date,'Money lent to '||(SELECT name FROM users WHERE id=NEW.borrower_id)||' · '||NEW.note,NEW.responded_at);
  INSERT INTO personal_loan_entries VALUES('pl_l_'||NEW.id||'_'||NEW.borrower_id,NEW.borrower_id,NEW.borrower_account_id,NEW.id,'loan',NEW.id,'loan_borrowed',NEW.amount,NEW.date,'Money borrowed from '||(SELECT name FROM users WHERE id=NEW.lender_id)||' · '||NEW.note,NEW.responded_at);
END;

CREATE TRIGGER plan_agreement_guard BEFORE INSERT ON personal_loans WHEN NEW.plan_id IS NOT NULL BEGIN
  SELECT CASE WHEN NEW.status<>'pending' OR NEW.creator_id<>NEW.lender_id
    OR NEW.lender_account_id IS NOT NULL OR NEW.borrower_account_id IS NOT NULL
    OR NOT EXISTS(SELECT 1 FROM connections WHERE id=NEW.connection_id AND status='accepted'
      AND ((requester_id=NEW.lender_id AND recipient_id=NEW.borrower_id)
        OR (requester_id=NEW.borrower_id AND recipient_id=NEW.lender_id)))
    OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.borrower_id AND currency=NEW.currency)
    OR NOT EXISTS(SELECT 1 FROM accounts a WHERE a.id=NEW.plan_id AND a.user_id=NEW.lender_id
      AND a.type='loan' AND a.on_behalf_of IS NOT NULL AND a.currency=NEW.currency AND a.archived=0
      AND NEW.date=COALESCE(a.sent_date,a.balance_date,a.start_date)
      AND NEW.amount>=a.principal-a.opening_paid+COALESCE((SELECT SUM(interest) FROM loan_payments WHERE loan_id=a.id),0)
      AND NEW.disbursed=CASE WHEN a.balance_date IS NULL THEN a.principal-a.financed_fee ELSE 0 END)
    OR EXISTS(SELECT 1 FROM loan_collections WHERE loan_id=NEW.plan_id)
    THEN RAISE(ABORT,'invalid personal loan agreement') END;
END;
CREATE TRIGGER plan_agreement_accepted AFTER UPDATE OF status ON personal_loans
WHEN NEW.status='accepted' AND NEW.plan_id IS NOT NULL AND NEW.borrower_account_id IS NOT NULL BEGIN
  INSERT INTO personal_loan_entries VALUES('pl_l_'||NEW.id||'_'||NEW.borrower_id,NEW.borrower_id,NEW.borrower_account_id,NEW.id,'loan',NEW.id,'loan_borrowed',NEW.disbursed,NEW.date,'Loan received from '||(SELECT name FROM users WHERE id=NEW.lender_id),NEW.responded_at);
END;
