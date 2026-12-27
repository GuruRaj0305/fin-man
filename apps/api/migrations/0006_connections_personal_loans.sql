CREATE TABLE connections (
  id TEXT PRIMARY KEY,
  requester_id INTEGER NOT NULL REFERENCES users(id),
  recipient_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL CHECK(status IN ('pending','accepted','rejected','cancelled','removed','blocked')),
  blocked_by INTEGER REFERENCES users(id),
  declined_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK(requester_id<>recipient_id),
  CHECK((status='blocked' AND blocked_by IN (requester_id,recipient_id)) OR (status<>'blocked' AND blocked_by IS NULL))
);
CREATE UNIQUE INDEX connections_pair ON connections(MIN(requester_id,recipient_id),MAX(requester_id,recipient_id));
CREATE INDEX connections_recipient ON connections(recipient_id,status);
CREATE TABLE social_rate_limits (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  window INTEGER NOT NULL,
  attempts INTEGER NOT NULL,
  PRIMARY KEY(user_id,scope)
);
CREATE TABLE personal_loans (
  id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES connections(id),
  creator_id INTEGER NOT NULL REFERENCES users(id),
  lender_id INTEGER NOT NULL REFERENCES users(id),
  borrower_id INTEGER NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 1000000000000),
  currency TEXT NOT NULL,
  date TEXT NOT NULL,
  due_date TEXT,
  note TEXT NOT NULL DEFAULT '',
  lender_account_id TEXT,
  borrower_account_id TEXT,
  status TEXT NOT NULL CHECK(status IN ('pending','accepted','rejected','cancelled','reversed')),
  created_at TEXT NOT NULL,
  responded_at TEXT,
  CHECK(lender_id<>borrower_id AND creator_id IN (lender_id,borrower_id)),
  CHECK(due_date IS NULL OR due_date>=date)
);
CREATE INDEX personal_loans_lender ON personal_loans(lender_id,created_at);
CREATE INDEX personal_loans_borrower ON personal_loans(borrower_id,created_at);
CREATE TABLE personal_repayments (
  id TEXT PRIMARY KEY,
  loan_id TEXT NOT NULL REFERENCES personal_loans(id),
  proposer_id INTEGER NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 1000000000000),
  date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  payer_account_id TEXT,
  receiver_account_id TEXT,
  status TEXT NOT NULL CHECK(status IN ('pending','accepted','rejected','cancelled')),
  reversed INTEGER NOT NULL DEFAULT 0 CHECK(reversed IN (0,1)),
  created_at TEXT NOT NULL,
  responded_at TEXT
);
CREATE UNIQUE INDEX personal_repayments_pending ON personal_repayments(loan_id) WHERE status='pending';
CREATE INDEX personal_repayments_loan ON personal_repayments(loan_id,responded_at,id);
CREATE TABLE personal_reversals (
  id TEXT PRIMARY KEY,
  loan_id TEXT NOT NULL REFERENCES personal_loans(id),
  requester_id INTEGER NOT NULL REFERENCES users(id),
  repayment_id TEXT REFERENCES personal_repayments(id),
  reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','accepted','rejected','cancelled')),
  created_at TEXT NOT NULL,
  responded_at TEXT
);
CREATE UNIQUE INDEX personal_reversals_pending ON personal_reversals(loan_id) WHERE status='pending';
CREATE TABLE personal_loan_entries (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  loan_id TEXT NOT NULL REFERENCES personal_loans(id),
  event_kind TEXT NOT NULL CHECK(event_kind IN ('loan','repayment','reversal')),
  event_id TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('loan_lent','loan_borrowed','loan_repayment_in','loan_repayment_out')),
  amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 1000000000000),
  date TEXT NOT NULL,
  note TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(event_kind,event_id,user_id)
);
CREATE INDEX personal_loan_entries_owner ON personal_loan_entries(user_id,date);

CREATE TRIGGER personal_loan_insert_guard BEFORE INSERT ON personal_loans BEGIN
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
  SELECT CASE WHEN NEW.id<>OLD.id OR NEW.connection_id<>OLD.connection_id OR NEW.creator_id<>OLD.creator_id
    OR NEW.lender_id<>OLD.lender_id OR NEW.borrower_id<>OLD.borrower_id OR NEW.amount<>OLD.amount
    OR NEW.currency<>OLD.currency OR NEW.date<>OLD.date OR NEW.due_date IS NOT OLD.due_date OR NEW.note<>OLD.note
    OR NEW.created_at<>OLD.created_at
    OR NOT ((OLD.status='pending' AND NEW.status IN ('accepted','rejected','cancelled'))
      OR (OLD.status='accepted' AND NEW.status='reversed' AND EXISTS(SELECT 1 FROM personal_reversals WHERE loan_id=OLD.id AND repayment_id IS NULL AND status='accepted')))
    THEN RAISE(ABORT,'personal loan has already been resolved or terms changed') END;
  SELECT CASE WHEN NEW.status='accepted' AND (
    NOT EXISTS(SELECT 1 FROM connections WHERE id=NEW.connection_id AND status='accepted')
    OR NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.lender_account_id AND user_id=NEW.lender_id AND type IN ('bank','savings','cash') AND archived=0 AND currency=NEW.currency)
    OR NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.borrower_account_id AND user_id=NEW.borrower_id AND type IN ('bank','savings','cash') AND archived=0 AND currency=NEW.currency)
    OR (OLD.lender_account_id IS NOT NULL AND NEW.lender_account_id<>OLD.lender_account_id)
    OR (OLD.borrower_account_id IS NOT NULL AND NEW.borrower_account_id<>OLD.borrower_account_id)
  ) THEN RAISE(ABORT,'personal loan account or connection is unavailable') END;
END;
CREATE TRIGGER personal_loan_accepted AFTER UPDATE OF status ON personal_loans WHEN NEW.status='accepted' BEGIN
  INSERT INTO personal_loan_entries VALUES('pl_l_'||NEW.id||'_'||NEW.lender_id,NEW.lender_id,NEW.lender_account_id,NEW.id,'loan',NEW.id,'loan_lent',NEW.amount,NEW.date,'Money lent to '||(SELECT name FROM users WHERE id=NEW.borrower_id)||' · '||NEW.note,NEW.responded_at);
  INSERT INTO personal_loan_entries VALUES('pl_l_'||NEW.id||'_'||NEW.borrower_id,NEW.borrower_id,NEW.borrower_account_id,NEW.id,'loan',NEW.id,'loan_borrowed',NEW.amount,NEW.date,'Money borrowed from '||(SELECT name FROM users WHERE id=NEW.lender_id)||' · '||NEW.note,NEW.responded_at);
END;

CREATE TRIGGER personal_repayment_insert_guard BEFORE INSERT ON personal_repayments BEGIN
  SELECT CASE WHEN NEW.status<>'pending' OR NEW.reversed<>0 OR NOT EXISTS(
    SELECT 1 FROM personal_loans l WHERE l.id=NEW.loan_id AND l.status='accepted'
      AND NEW.proposer_id IN (l.lender_id,l.borrower_id) AND NEW.date>=l.date
      AND NEW.amount<=l.amount-COALESCE((SELECT SUM(amount) FROM personal_repayments WHERE loan_id=l.id AND status='accepted' AND reversed=0),0)
      AND NEW.date>=COALESCE((SELECT MAX(date) FROM personal_repayments WHERE loan_id=l.id AND status='accepted' AND reversed=0),l.date)
      AND ((NEW.proposer_id=l.borrower_id AND NEW.receiver_account_id IS NULL AND EXISTS(SELECT 1 FROM accounts WHERE id=NEW.payer_account_id AND user_id=l.borrower_id AND type IN ('bank','savings','cash') AND archived=0 AND currency=l.currency))
        OR (NEW.proposer_id=l.lender_id AND NEW.payer_account_id IS NULL AND EXISTS(SELECT 1 FROM accounts WHERE id=NEW.receiver_account_id AND user_id=l.lender_id AND type IN ('bank','savings','cash') AND archived=0 AND currency=l.currency)))
  ) OR EXISTS(SELECT 1 FROM personal_reversals WHERE loan_id=NEW.loan_id AND status='pending')
    THEN RAISE(ABORT,'personal repayment conflicts with the outstanding balance, account or chronology') END;
END;
CREATE TRIGGER personal_repayment_update_guard BEFORE UPDATE ON personal_repayments BEGIN
  SELECT CASE WHEN NEW.id<>OLD.id OR NEW.loan_id<>OLD.loan_id OR NEW.proposer_id<>OLD.proposer_id
    OR NEW.amount<>OLD.amount OR NEW.date<>OLD.date OR NEW.note<>OLD.note OR NEW.created_at<>OLD.created_at
    OR NOT ((OLD.status='pending' AND NEW.status IN ('accepted','rejected','cancelled') AND NEW.reversed=0)
      OR (OLD.status='accepted' AND NEW.status='accepted' AND OLD.reversed=0 AND NEW.reversed=1 AND EXISTS(SELECT 1 FROM personal_reversals WHERE repayment_id=OLD.id AND status='accepted')))
    THEN RAISE(ABORT,'personal repayment has already been resolved or terms changed') END;
  SELECT CASE WHEN OLD.status='pending' AND NEW.status='accepted' AND NOT EXISTS(
    SELECT 1 FROM personal_loans l WHERE l.id=NEW.loan_id AND l.status='accepted'
      AND NEW.amount<=l.amount-COALESCE((SELECT SUM(amount) FROM personal_repayments WHERE loan_id=l.id AND status='accepted' AND reversed=0),0)
      AND EXISTS(SELECT 1 FROM accounts WHERE id=NEW.payer_account_id AND user_id=l.borrower_id AND type IN ('bank','savings','cash') AND archived=0 AND currency=l.currency)
      AND EXISTS(SELECT 1 FROM accounts WHERE id=NEW.receiver_account_id AND user_id=l.lender_id AND type IN ('bank','savings','cash') AND archived=0 AND currency=l.currency)
      AND (OLD.payer_account_id IS NULL OR OLD.payer_account_id=NEW.payer_account_id)
      AND (OLD.receiver_account_id IS NULL OR OLD.receiver_account_id=NEW.receiver_account_id)
  ) THEN RAISE(ABORT,'personal repayment account or outstanding balance changed') END;
END;
CREATE TRIGGER personal_repayment_accepted AFTER UPDATE OF status ON personal_repayments WHEN OLD.status='pending' AND NEW.status='accepted' BEGIN
  INSERT INTO personal_loan_entries SELECT 'pl_p_'||NEW.id||'_'||l.borrower_id,l.borrower_id,NEW.payer_account_id,l.id,'repayment',NEW.id,'loan_repayment_out',NEW.amount,NEW.date,'Repayment sent · '||NEW.note,NEW.responded_at FROM personal_loans l WHERE l.id=NEW.loan_id;
  INSERT INTO personal_loan_entries SELECT 'pl_p_'||NEW.id||'_'||l.lender_id,l.lender_id,NEW.receiver_account_id,l.id,'repayment',NEW.id,'loan_repayment_in',NEW.amount,NEW.date,'Repayment received · '||NEW.note,NEW.responded_at FROM personal_loans l WHERE l.id=NEW.loan_id;
END;

CREATE TRIGGER personal_reversal_insert_guard BEFORE INSERT ON personal_reversals BEGIN
  SELECT CASE WHEN NEW.status<>'pending' OR NOT EXISTS(SELECT 1 FROM personal_loans WHERE id=NEW.loan_id AND status='accepted' AND NEW.requester_id IN (lender_id,borrower_id))
    OR EXISTS(SELECT 1 FROM personal_repayments WHERE loan_id=NEW.loan_id AND status='pending')
    OR (NEW.repayment_id IS NULL AND EXISTS(SELECT 1 FROM personal_repayments WHERE loan_id=NEW.loan_id AND status='accepted' AND reversed=0))
    OR (NEW.repayment_id IS NOT NULL AND NEW.repayment_id IS NOT (SELECT id FROM personal_repayments WHERE loan_id=NEW.loan_id AND status='accepted' AND reversed=0 ORDER BY responded_at DESC,id DESC LIMIT 1))
    THEN RAISE(ABORT,'personal loan correction must undo the latest confirmed payment first') END;
END;
CREATE TRIGGER personal_reversal_update_guard BEFORE UPDATE ON personal_reversals BEGIN
  SELECT CASE WHEN OLD.status<>'pending' OR NEW.status NOT IN ('accepted','rejected','cancelled')
    OR NEW.id<>OLD.id OR NEW.loan_id<>OLD.loan_id OR NEW.requester_id<>OLD.requester_id OR NEW.repayment_id IS NOT OLD.repayment_id
    OR NEW.reason<>OLD.reason OR NEW.created_at<>OLD.created_at
    THEN RAISE(ABORT,'personal loan correction has already been resolved') END;
END;
CREATE TRIGGER personal_reversal_accepted AFTER UPDATE OF status ON personal_reversals WHEN NEW.status='accepted' BEGIN
  INSERT INTO personal_loan_entries
    SELECT 'pl_r_'||NEW.id||'_'||e.user_id,e.user_id,e.account_id,e.loan_id,'reversal',NEW.id,
      CASE e.type WHEN 'loan_lent' THEN 'loan_repayment_in' WHEN 'loan_borrowed' THEN 'loan_repayment_out' WHEN 'loan_repayment_in' THEN 'loan_lent' ELSE 'loan_borrowed' END,
      e.amount,e.date,'Correction · '||NEW.reason,NEW.responded_at
    FROM personal_loan_entries e WHERE e.loan_id=NEW.loan_id AND e.event_kind=CASE WHEN NEW.repayment_id IS NULL THEN 'loan' ELSE 'repayment' END AND e.event_id=COALESCE(NEW.repayment_id,NEW.loan_id);
  UPDATE personal_repayments SET reversed=1 WHERE id=NEW.repayment_id;
  UPDATE personal_loans SET status='reversed' WHERE id=NEW.loan_id AND NEW.repayment_id IS NULL;
END;
CREATE TRIGGER personal_entry_insert_guard BEFORE INSERT ON personal_loan_entries BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM personal_loans l JOIN accounts a ON a.id=NEW.account_id WHERE l.id=NEW.loan_id AND NEW.user_id IN (l.lender_id,l.borrower_id) AND a.user_id=NEW.user_id AND a.currency=l.currency AND a.type IN ('bank','savings','cash'))
    THEN RAISE(ABORT,'personal loan ledger ownership mismatch') END;
END;
CREATE TRIGGER personal_entry_immutable_update BEFORE UPDATE ON personal_loan_entries BEGIN
  SELECT RAISE(ABORT,'personal loan ledger is immutable');
END;
CREATE TRIGGER personal_entry_immutable_delete BEFORE DELETE ON personal_loan_entries BEGIN
  SELECT RAISE(ABORT,'personal loan ledger is immutable');
END;
CREATE TRIGGER connections_closed AFTER UPDATE OF status ON connections WHEN NEW.status IN ('removed','blocked') BEGIN
  UPDATE personal_loans SET status='cancelled',responded_at=NEW.updated_at WHERE connection_id=NEW.id AND status='pending';
END;
CREATE TRIGGER personal_loan_currency_guard BEFORE UPDATE OF currency ON users WHEN NEW.currency<>OLD.currency BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM personal_loans WHERE (lender_id=OLD.id OR borrower_id=OLD.id) AND status='pending')
    OR EXISTS(SELECT 1 FROM personal_loan_entries WHERE user_id=OLD.id)
    THEN RAISE(ABORT,'personal loan currency is locked by shared history or pending requests') END;
END;
CREATE TRIGGER personal_loan_account_update_guard BEFORE UPDATE OF type,currency ON accounts WHEN NEW.type<>OLD.type OR NEW.currency<>OLD.currency BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM personal_loan_entries WHERE account_id=OLD.id)
    OR EXISTS(SELECT 1 FROM personal_loans WHERE status='pending' AND (lender_account_id=OLD.id OR borrower_account_id=OLD.id))
    OR EXISTS(SELECT 1 FROM personal_repayments WHERE status='pending' AND (payer_account_id=OLD.id OR receiver_account_id=OLD.id))
    THEN RAISE(ABORT,'personal loan account type and currency are locked') END;
END;
CREATE TRIGGER personal_loan_account_delete_guard BEFORE DELETE ON accounts BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM personal_loans WHERE status='pending' AND (lender_account_id=OLD.id OR borrower_account_id=OLD.id))
    OR EXISTS(SELECT 1 FROM personal_repayments WHERE status='pending' AND (payer_account_id=OLD.id OR receiver_account_id=OLD.id))
    THEN RAISE(ABORT,'personal loan pending request references this account') END;
END;

CREATE TABLE social_revisions (user_id INTEGER PRIMARY KEY REFERENCES users(id),version INTEGER NOT NULL DEFAULT 0);
CREATE TRIGGER connections_revision_insert AFTER INSERT ON connections BEGIN
  INSERT INTO social_revisions(user_id,version) VALUES(NEW.requester_id,1) ON CONFLICT(user_id) DO UPDATE SET version=version+1;
  INSERT INTO social_revisions(user_id,version) VALUES(NEW.recipient_id,1) ON CONFLICT(user_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER connections_revision_update AFTER UPDATE ON connections BEGIN
  INSERT INTO social_revisions(user_id,version) VALUES(NEW.requester_id,1) ON CONFLICT(user_id) DO UPDATE SET version=version+1;
  INSERT INTO social_revisions(user_id,version) VALUES(NEW.recipient_id,1) ON CONFLICT(user_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER personal_loans_revision_insert AFTER INSERT ON personal_loans BEGIN
  INSERT INTO social_revisions(user_id,version) VALUES(NEW.lender_id,1) ON CONFLICT(user_id) DO UPDATE SET version=version+1;
  INSERT INTO social_revisions(user_id,version) VALUES(NEW.borrower_id,1) ON CONFLICT(user_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER personal_loans_revision_update AFTER UPDATE ON personal_loans BEGIN
  INSERT INTO social_revisions(user_id,version) VALUES(NEW.lender_id,1) ON CONFLICT(user_id) DO UPDATE SET version=version+1;
  INSERT INTO social_revisions(user_id,version) VALUES(NEW.borrower_id,1) ON CONFLICT(user_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER personal_repayments_revision_insert AFTER INSERT ON personal_repayments BEGIN
  INSERT INTO social_revisions(user_id,version) SELECT l.lender_id,1 FROM personal_loans l WHERE l.id=NEW.loan_id ON CONFLICT(user_id) DO UPDATE SET version=version+1;
  INSERT INTO social_revisions(user_id,version) SELECT l.borrower_id,1 FROM personal_loans l WHERE l.id=NEW.loan_id ON CONFLICT(user_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER personal_repayments_revision_update AFTER UPDATE ON personal_repayments BEGIN
  INSERT INTO social_revisions(user_id,version) SELECT l.lender_id,1 FROM personal_loans l WHERE l.id=NEW.loan_id ON CONFLICT(user_id) DO UPDATE SET version=version+1;
  INSERT INTO social_revisions(user_id,version) SELECT l.borrower_id,1 FROM personal_loans l WHERE l.id=NEW.loan_id ON CONFLICT(user_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER personal_reversals_revision_insert AFTER INSERT ON personal_reversals BEGIN
  INSERT INTO social_revisions(user_id,version) SELECT l.lender_id,1 FROM personal_loans l WHERE l.id=NEW.loan_id ON CONFLICT(user_id) DO UPDATE SET version=version+1;
  INSERT INTO social_revisions(user_id,version) SELECT l.borrower_id,1 FROM personal_loans l WHERE l.id=NEW.loan_id ON CONFLICT(user_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER personal_reversals_revision_update AFTER UPDATE ON personal_reversals BEGIN
  INSERT INTO social_revisions(user_id,version) SELECT l.lender_id,1 FROM personal_loans l WHERE l.id=NEW.loan_id ON CONFLICT(user_id) DO UPDATE SET version=version+1;
  INSERT INTO social_revisions(user_id,version) SELECT l.borrower_id,1 FROM personal_loans l WHERE l.id=NEW.loan_id ON CONFLICT(user_id) DO UPDATE SET version=version+1;
END;
