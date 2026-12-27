import type { Dataset, Transaction, PrivateLoanRecord } from './schemas';

/** Private records generate one immutable cash posting per event. Opening debt never moves cash. */
export function privateLoanTransactions(
  data: Pick<Dataset, 'private_loans' | 'private_repayments' | 'private_corrections'>,
): Transaction[] {
  const result: Transaction[] = [];
  const post = (
    loan: PrivateLoanRecord,
    id: string,
    account: string,
    amount: number,
    date: string,
    created: string,
    type: Transaction['type'],
    note: string,
  ) => {
    result.push({
      id,
      account_id: account,
      amount,
      date,
      created_at: created,
      type,
      note: note.trim(),
      to_account_id: null,
      category_id: null,
      tags: [],
      personal_loan_id: loan.id,
      loan_mode: 'private',
    });
  };
  for (const loan of data.private_loans) {
    if (loan.funding === 'payment' && loan.account_id)
      post(
        loan,
        `pv_l_${loan.id}`,
        loan.account_id,
        loan.amount,
        loan.date,
        loan.created_at,
        loan.direction === 'lend' ? 'loan_lent' : 'loan_borrowed',
        `Money ${loan.direction === 'lend' ? 'lent to' : 'borrowed from'} ${loan.counterparty_name} · ${loan.note}`,
      );
    for (const payment of data.private_repayments.filter((p) => p.loan_id === loan.id))
      post(
        loan,
        `pv_p_${payment.id}`,
        payment.account_id,
        payment.amount,
        payment.date,
        payment.created_at,
        loan.direction === 'lend' ? 'loan_repayment_in' : 'loan_repayment_out',
        `Repayment ${loan.direction === 'lend' ? 'received' : 'sent'} · ${payment.note}`,
      );
    for (const correction of data.private_corrections.filter((c) => c.loan_id === loan.id)) {
      const original = correction.repayment_id
        ? result.find((t) => t.id === `pv_p_${correction.repayment_id}`)
        : result.find((t) => t.id === `pv_l_${loan.id}`);
      if (original) {
        const opposite = {
          loan_lent: 'loan_repayment_in',
          loan_borrowed: 'loan_repayment_out',
          loan_repayment_in: 'loan_lent',
          loan_repayment_out: 'loan_borrowed',
        } as const;
        post(
          loan,
          `pv_c_${correction.id}`,
          original.account_id,
          original.amount,
          original.date,
          correction.created_at,
          opposite[original.type as keyof typeof opposite],
          `Correction · ${correction.reason}`,
        );
      }
    }
  }
  return result;
}
