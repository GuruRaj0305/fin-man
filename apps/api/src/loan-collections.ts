import {
  loanTrackingStart,
  openingPrincipal,
  type Account,
  type Dataset,
  type LoanCollection,
  type Payment,
  type Transaction,
} from '@folio/shared';

export function collectionsForPlans(data: Dataset): LoanCollection[] {
  const linked = new Map(
    data.plan_links
      .filter((l) => l.plan_id && l.status === 'accepted')
      .map((l) => [l.id, l.plan_id!]),
  );
  if (!linked.size) return data.loan_collections;
  const collections = [...data.loan_collections];
  for (const t of data.transactions) {
    const loan_id = t.personal_loan_id && linked.get(t.personal_loan_id);
    if (loan_id)
      collections.push({
        loan_id,
        id: t.id,
        date: t.date,
        account_id: t.account_id,
        amount: t.amount,
        note: t.note,
        created_at: t.created_at,
        kind: t.type === 'loan_repayment_in' ? 'received' : 'returned',
      });
  }
  return collections;
}

// Keep the original lender expense and collection rows in backups. Only
// project the two cash movements for account history, budgets and reports.
export function loanLedger(data: Dataset): Dataset {
  const plans = new Map(data.accounts.filter((a) => a.on_behalf_of).map((a) => [a.id, a]));
  if (!plans.size) return data;
  const payments = new Map(
    data.loan_payments
      .filter((p) => plans.has(p.loan_id))
      .map((p) => [p.transaction_id, p.loan_id]),
  );
  const transactions = data.transactions.map((t): Transaction => {
    const id = payments.get(t.id);
    if (!id) return t;
    return {
      ...t,
      type: 'emi_payment',
      category_id: null,
      for_loan_id: id,
      note: t.note + ' · For ' + plans.get(id)!.on_behalf_of,
    };
  });
  for (const a of plans.values()) {
    if (!a.proceeds_account_id || !a.sent_account_id) continue;
    const common = {
      for_loan_id: a.id,
      created_at: a.created_at,
      amount: a.principal! - a.financed_fee,
      to_account_id: null,
      category_id: null,
      tags: [],
    };
    transactions.push(
      {
        ...common,
        id: 'in_' + a.id,
        type: 'emi_proceeds',
        date: a.start_date!,
        account_id: a.proceeds_account_id,
        note: 'Loan proceeds · ' + a.name,
      },
      {
        ...common,
        id: 'out_' + a.id,
        type: 'emi_forwarded',
        date: a.sent_date!,
        account_id: a.sent_account_id,
        note: 'Sent to ' + a.on_behalf_of + ' · ' + a.name,
      },
    );
  }
  for (const c of data.loan_collections) {
    const loan = plans.get(c.loan_id)!;
    const received = c.kind === 'received';
    transactions.push({
      id: c.id,
      payment_reference: c.payment_reference,
      created_at: c.created_at,
      date: c.date,
      amount: c.amount,
      account_id: c.account_id,
      to_account_id: null,
      category_id: null,
      tags: [],
      type: received ? 'emi_collection' : 'emi_return',
      for_loan_id: loan.id,
      note: [`${received ? 'From' : 'Returned to'} ${loan.on_behalf_of}`, loan.name, c.note]
        .filter(Boolean)
        .join(' · '),
    });
  }
  return { ...data, transactions };
}

// Only recognize interest as it is paid. A confirmed agreement caps the
// receivable. At payoff the actual lender cost is final, so any difference
// from the agreed total belongs to the owner, not an open-ended IOU.
function claim(cost: number, paid: number, agreed?: number) {
  if (agreed === undefined) return cost;
  return cost === paid ? agreed : Math.min(cost, agreed);
}

export function collectionSummary(
  loan: Account,
  payments: Payment[],
  collections: LoanCollection[],
  nextAmount: number | null,
  agreed?: number,
) {
  const paid = payments.reduce((sum, p) => sum + p.amount, 0);
  const received = collections.reduce(
    (sum, c) => sum + (c.kind === 'received' ? c.amount : -c.amount),
    0,
  );
  const interest = payments.reduce((sum, p) => sum + p.interest, 0);
  // Until the lender is paid, a collection only changes cash and the claim
  // against the friend. Future interest isn't part of today's receivable.
  return {
    received,
    paid,
    balance: claim(openingPrincipal(loan) + interest, paid, agreed) - received,
    covered: Math.max(0, paid - received),
    in_hand: Math.max(0, received - paid),
    next_amount: nextAmount,
    to_collect: Math.max(0, paid + (nextAmount ?? 0) - received),
  };
}

export function collectionBalances(data: Dataset, asOf: string) {
  const balances = new Map(
    data.accounts
      .filter(
        (a) =>
          a.on_behalf_of &&
          a.currency === data.currency &&
          (a.sent_date ?? loanTrackingStart(a)) <= asOf,
      )
      .map((a) => [a.id, openingPrincipal(a)]),
  );
  const paid = new Map<string, number>();
  for (const p of data.loan_payments)
    if (p.date <= asOf && balances.has(p.loan_id)) {
      balances.set(p.loan_id, balances.get(p.loan_id)! + p.interest);
      paid.set(p.loan_id, (paid.get(p.loan_id) ?? 0) + p.amount);
    }
  for (const link of data.plan_links) {
    const id = link.plan_id;
    if (id && link.status === 'accepted' && link.date <= asOf && balances.has(id))
      balances.set(id, claim(balances.get(id)!, paid.get(id) ?? 0, link.amount));
  }
  for (const c of collectionsForPlans(data))
    if (c.date <= asOf && balances.has(c.loan_id))
      balances.set(
        c.loan_id,
        balances.get(c.loan_id)! + (c.kind === 'received' ? -c.amount : c.amount),
      );
  let owed = 0,
    credit = 0;
  for (const balance of balances.values()) {
    if (balance >= 0) owed += balance;
    else credit -= balance;
  }
  return { owed, credit };
}
