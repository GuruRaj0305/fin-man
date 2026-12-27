import { useState } from 'react';
import {
  calculateEmi,
  estimateLoanRate,
  openingPrincipal,
  toMinor,
  type Account,
  type Dataset,
} from '@folio/shared';
import { today } from '../lib';
import { amount, AmountField, Field, Money, str } from './ui';

export function readLoanFields(f: FormData) {
  const financed_fee = str(f, 'fee') ? amount(f, 'fee') : 0;
  const principal = amount(f, 'principal') + financed_fee;
  const balance_date = str(f, 'balance_date') || null;
  const opening_paid = !balance_date
    ? 0
    : str(f, 'basis') === 'paid'
      ? amount(f, 'balance')
      : principal - amount(f, 'balance');
  if (opening_paid < 0 || opening_paid > principal)
    throw new Error('The opening amount cannot exceed the financed principal.');
  return {
    principal,
    financed_fee,
    opening_paid,
    balance_date,
    first_due_date: str(f, 'first_due') || null,
    start_date: str(f, 'start_date'),
    lender: str(f, 'lender') || null,
    rate_bps: str(f, 'rate') ? amount(f, 'rate') : null,
    rate_estimated: f.has('estimate'),
    emi: str(f, 'emi') ? amount(f, 'emi') : null,
    tenure_months: str(f, 'tenure') ? Number(str(f, 'tenure')) : null,
  };
}

function preview(value: string) {
  try {
    return toMinor(value);
  } catch {
    return null;
  }
}

export function LoanFields({
  existing,
  lender,
  data,
}: {
  existing?: Account;
  lender?: string;
  data: Dataset;
}) {
  const payments = data.loan_payments.filter((p) => p.loan_id === existing?.id);
  const locked = payments.length > 0;
  const rateLocked = payments.some((p) => p.kind === 'emi' && p.allocation === 'auto');
  const transfer = existing?.principal ? existing.principal - existing.financed_fee : undefined;
  const initialBalance = existing?.balance_date ? openingPrincipal(existing) : undefined;
  const [tracking, setTracking] = useState(!!existing?.balance_date);
  const [basis, setBasis] = useState('remaining');
  const [received, setReceived] = useState(transfer ?? 0);
  const [fee, setFee] = useState(existing?.financed_fee ?? 0);
  const [balance, setBalance] = useState<number | null>(initialBalance ?? null);
  const [rate, setRate] = useState(existing?.rate_estimated ? null : (existing?.rate_bps ?? null));
  const [estimate, setEstimate] = useState(existing?.rate_estimated ?? false);
  const [emi, setEmi] = useState(existing?.emi ?? 0);
  const [months, setMonths] = useState(existing?.tenure_months ?? 0);
  const total = received + fee;
  const eligible = rate === null && months > 0 && emi > 0 && total > 0;
  const inferred = eligible ? estimateLoanRate(total, months, emi) : null;
  const autoEmi =
    rate !== null &&
    rate >= 0 &&
    rate <= 10000 &&
    total > 0 &&
    !emi &&
    Number.isInteger(months) &&
    months >= 1 &&
    months <= 600
      ? calculateEmi(total, rate, months)
      : null;
  const lenders = [
    ...new Set(data.accounts.filter((a) => a.type === 'loan').map((a) => a.lender || a.name)),
  ];
  return (
    <>
      <div className="form-grid">
        <Field label="Lender">
          <input
            name="lender"
            list="loan-lenders"
            maxLength={120}
            defaultValue={existing?.lender ?? lender ?? ''}
            placeholder="e.g. Slice"
          />
        </Field>
        <datalist id="loan-lenders">
          {lenders.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <Field label="Start date">
          <input
            name="start_date"
            type="date"
            required
            readOnly={locked}
            defaultValue={existing?.start_date ?? today()}
          />
        </Field>
        <AmountField
          label="Principal"
          name="principal"
          readOnly={locked}
          value={transfer}
          onChange={(e) => setReceived(preview(e.target.value) ?? 0)}
        />
        <AmountField
          label="Financed fee (optional)"
          name="fee"
          readOnly={locked}
          min="0"
          required={false}
          value={existing?.financed_fee || undefined}
          onChange={(e) => setFee(preview(e.target.value) ?? 0)}
        />
      </div>
      <div className="loan-opening">
        <div className="credit-row">
          <span>Financed principal</span>
          <strong>
            <Money value={total} />
          </strong>
        </div>
        <small>
          Enter the amount received as principal. Add a fee only if your lender financed it and it
          isn’t included above.
        </small>
        <label className="loan-check">
          <input
            type="checkbox"
            checked={tracking}
            disabled={locked}
            onChange={(e) => {
              setTracking(e.target.checked);
              setBasis('remaining');
              setBalance(initialBalance ?? null);
            }}
          />
          Already repaying this loan
        </label>
        {tracking && (
          <>
            <div className="form-grid">
              <Field label="Balance date">
                <input
                  name="balance_date"
                  type="date"
                  required
                  readOnly={locked}
                  max={today()}
                  defaultValue={existing?.balance_date ?? today()}
                />
              </Field>
              <Field label="Statement shows">
                <select
                  name="basis"
                  value={basis}
                  disabled={locked}
                  onChange={(e) => {
                    setBasis(e.target.value);
                    setBalance(e.target.value === 'remaining' ? (initialBalance ?? null) : null);
                  }}
                >
                  <option value="remaining">Remaining principal</option>
                  <option value="paid">Principal already paid</option>
                </select>
              </Field>
              <AmountField
                key={basis}
                label={basis === 'remaining' ? 'Remaining principal' : 'Principal already paid'}
                name="balance"
                min="0"
                readOnly={locked}
                value={basis === 'remaining' ? initialBalance : undefined}
                onChange={(e) => setBalance(preview(e.target.value))}
              />
              <div className="field">
                <span>
                  {basis === 'remaining' ? 'Principal already paid' : 'Remaining principal'}
                </span>
                <strong>
                  <Money value={balance === null ? null : total - balance} />
                </strong>
              </div>
            </div>
            <small>
              Tracking starts on the balance date. Earlier payments won’t be deducted from your
              accounts again.
            </small>
          </>
        )}
      </div>
      <h3 className="loan-terms-heading">Repayment details · optional</h3>
      <div className="form-grid">
        <AmountField
          label="EMI (optional)"
          name="emi"
          required={false}
          readOnly={rateLocked && estimate}
          value={existing?.emi ?? undefined}
          onChange={(e) => setEmi(preview(e.target.value) ?? 0)}
        />
        <Field label="Tenure (months)">
          <input
            name="tenure"
            type="number"
            min="1"
            max="600"
            placeholder="Original term"
            readOnly={rateLocked && estimate}
            defaultValue={existing?.tenure_months ?? undefined}
            onChange={(e) => setMonths(Number(e.target.value))}
          />
        </Field>
        <Field label="Annual interest rate (%)">
          <input
            type="number"
            name="rate"
            min="0"
            max="100"
            step="0.01"
            readOnly={rateLocked}
            disabled={estimate}
            placeholder={estimate && inferred !== null ? (inferred / 100).toFixed(2) : 'Unknown'}
            defaultValue={
              existing?.rate_bps != null && !existing.rate_estimated
                ? existing.rate_bps / 100
                : undefined
            }
            onChange={(e) => setRate(preview(e.target.value))}
          />
        </Field>
        <Field
          label={locked ? 'First tracked EMI date' : tracking ? 'Next EMI date' : 'First EMI date'}
        >
          <input
            type="date"
            name="first_due"
            defaultValue={existing?.first_due_date ?? undefined}
          />
        </Field>
      </div>
      {(eligible || estimate) && (
        <div className="loan-estimate">
          {inferred !== null || estimate ? (
            <label className="loan-check">
              <input
                type="checkbox"
                name="estimate"
                checked={estimate}
                disabled={rateLocked}
                onChange={(e) => setEstimate(e.target.checked)}
              />
              {inferred !== null
                ? 'Use estimated annual rate of ' + (inferred / 100).toFixed(2) + '%'
                : 'Use estimated annual rate'}
            </label>
          ) : null}
          {estimate && rateLocked && <input type="hidden" name="estimate" value="on" />}
          <small>
            {inferred === null
              ? 'These terms cannot estimate a rate. You can still track actual payments.'
              : 'Estimate assumes equal monthly payments on the original financed amount.'}
          </small>
        </div>
      )}
      {autoEmi !== null && (
        <p className="hint">
          Calculated EMI{' '}
          <strong>
            <Money value={autoEmi} />
          </strong>
        </p>
      )}
      <p className="hint">
        {rate === null && !estimate
          ? 'Leave the rate blank to enter actual payment splits. Use 0 only for an interest-free loan.'
          : 'Leave EMI blank to calculate it from the rate and original tenure.'}{' '}
        If you skip the EMI date, we use one month after tracking starts.
      </p>
      {locked && (
        <p className="hint">
          Recorded payments lock the original balance and dates. Automatic splits also lock the
          interest rate.
        </p>
      )}
    </>
  );
}
