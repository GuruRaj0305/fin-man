-- Principal includes any fee financed by the lender. Opening repayments
-- are already reflected in the user's bank balance and have no expense row.
ALTER TABLE accounts ADD COLUMN financed_fee INTEGER NOT NULL DEFAULT 0 CHECK(financed_fee>=0);
ALTER TABLE accounts ADD COLUMN opening_paid INTEGER NOT NULL DEFAULT 0 CHECK(opening_paid>=0);
ALTER TABLE accounts ADD COLUMN balance_date TEXT;
ALTER TABLE accounts ADD COLUMN first_due_date TEXT;
ALTER TABLE accounts ADD COLUMN rate_estimated INTEGER NOT NULL DEFAULT 0 CHECK(rate_estimated IN (0,1));
ALTER TABLE loan_payments ADD COLUMN allocation TEXT NOT NULL DEFAULT 'auto' CHECK(allocation IN ('auto','manual'));

-- Keep the allocation and chronological checks inside the transaction, including
-- when two tabs both read the same opening balance.
DROP TRIGGER loan_payment_guard;
CREATE TRIGGER loan_payment_guard BEFORE INSERT ON loan_payments
WHEN NOT EXISTS (SELECT 1 FROM loan_payments WHERE id=NEW.id)
BEGIN
  SELECT CASE
    WHEN NEW.date < COALESCE((SELECT MAX(date) FROM loan_payments WHERE loan_id=NEW.loan_id),
                             (SELECT COALESCE(balance_date,start_date) FROM accounts WHERE id=NEW.loan_id))
      THEN RAISE(ABORT,'loan payment must be chronological')
    WHEN MAX(1, NEW.principal) > (SELECT principal-opening_paid FROM accounts WHERE id=NEW.loan_id) - COALESCE((SELECT SUM(principal) FROM loan_payments WHERE loan_id=NEW.loan_id),0)
      THEN RAISE(ABORT,'loan payment exceeds outstanding principal')
    WHEN NEW.kind='prepayment' AND (NEW.interest<>0 OR NEW.allocation<>'auto')
      THEN RAISE(ABORT,'loan payment prepayment must be principal only')
    WHEN NEW.kind='emi' AND NEW.allocation='auto' AND (
      NEW.principal=0 OR NEW.interest IS NOT
      ( ((SELECT principal-opening_paid FROM accounts WHERE id=NEW.loan_id) - COALESCE((SELECT SUM(principal) FROM loan_payments WHERE loan_id=NEW.loan_id),0)) * (SELECT rate_bps FROM accounts WHERE id=NEW.loan_id) + 60000 ) / 120000)
      THEN RAISE(ABORT,'loan payment allocation changed; retry')
  END;
END;
