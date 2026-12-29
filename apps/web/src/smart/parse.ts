import { currencies, dateSchema, parseCsv, toMinor } from '@folio/shared';

export type Source = 'text' | 'screenshot' | 'statement' | 'notification';
export type Payment = {
  description: string;
  amount: number;
  date: string;
  direction: 'in' | 'out' | '';
  account?: string;
  destination?: string;
  category?: string;
  type?: string;
  warning?: string;
};

const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const datePattern =
  /\b(?:(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})|(\d{1,2})[-/. ]([a-z]{3,9}|\d{1,2})[-/., ]+((?:19|20)?\d{2}))\b/i;
function readDate(input: string) {
  const m = input.match(datePattern);
  if (!m) return '';
  const year = m[1] ?? (m[6].length === 2 ? '20' + m[6] : m[6]);
  const month = m[2] ?? (Number(m[5]) || months.indexOf(m[5].slice(0, 3).toLowerCase()) + 1);
  const result =
    year + '-' + String(month).padStart(2, '0') + '-' + (m[3] ?? m[4]).padStart(2, '0');
  return dateSchema.safeParse(result).success ? result : '';
}
const number = '(?:\\d{1,3}(?:,\\d{2,3})*,\\d{3}|\\d+)(?:\\.\\d{1,2})?';
const token = '(?:₹|\\b(?:Rs\\.?|' + currencies.join('|') + ')|[$€£])';
const moneyPattern = new RegExp(token + '\\s*(' + number + ')(?!\\d|[.,]\\d)', 'ig');
const symbols: Record<string, string> = { '₹': 'INR', '€': 'EUR', '£': 'GBP', $: 'USD' };
function currencyCheck(text: string, currency: string) {
  for (const [found] of text.matchAll(new RegExp(token + '(?=\\s*[-+]?\\s*\\d|\\b)', 'ig'))) {
    const code = symbols[found] ?? (/^rs/i.test(found) ? 'INR' : found.toUpperCase());
    if (code !== currency)
      throw new Error(
        'This payment is in ' +
          code +
          '. Use a ' +
          currency +
          ' amount. Folio does not convert currencies.',
      );
  }
}
function minor(text: string) {
  const n = text
    .trim()
    .replace(new RegExp('^' + token + '\\s*', 'i'), '')
    .replace(/\s*(cr|dr)\.?$/i, '')
    .trim();
  if (!new RegExp('^[-+]?' + number + '$').test(n))
    throw new Error('Check the amount and its decimal places.');
  const v = toMinor(n.replace(/[, +]/g, ''));
  if (!v) throw new Error('Enter a non-zero payment amount.');
  return v;
}
function direction(text: string): Payment['direction'] {
  const incoming = /\b(credited|credit|received|deposited|refund(?:ed)?|salary|cashback|cr)\b/i;
  const outgoing =
    /\b(debited|debit|spent|paid|sent|withdrawn|withdrawal|purchased?|transferred|dr)\b/i;
  const a = text.search(incoming),
    b = text.replace(/credit card/gi, 'card').search(outgoing);
  if (/\b(refund(?:ed)?|cashback)\b/i.test(text)) return 'in';
  if (/\bcredit card\b/i.test(text)) return /\b(credited|received|cr)\b/i.test(text) ? 'in' : 'out';
  return a >= 0 && (b < 0 || a < b) ? 'in' : b >= 0 ? 'out' : '';
}
function checkMessage(text: string) {
  if (
    /\b(?:otp|one[ -]?time (?:password|code)|cvv|verification code|password|security code|pin)\b/i.test(
      text,
    )
  )
    throw new Error(
      'This looks like a security message. Only use completed payment confirmations.',
    );
  if (
    /\b(?:failed|declined|unsuccessful|pending|scheduled|cancelled|canceled|due on|request(?:ed)? money|payment request|will be debited|(?:was |is )?not (?:paid|debited|successful)|reversed|processing)\b/i.test(
      text,
    )
  )
    throw new Error('This does not look like a completed payment. Check its status first.');
}
export function parsePayment(input: string, today: string, currency: string): Payment {
  if (input.length > 12000) throw new Error('Paste one payment at a time.');
  checkMessage(input);
  const text = input.replace(/\s+/g, ' ').trim();
  // Never interpret available balance, limit or a UPI reference as the amount.
  const main = text.split(
    /\b(?:(?:avl|avail(?:able)?|closing|total)\.?\s*)?bal(?:ance)?\b|\bavailable limit\b/i,
  )[0];
  currencyCheck(main, currency);
  const amounts = Array.from(main.matchAll(moneyPattern));
  if (amounts.length !== Array.from(main.matchAll(new RegExp(token + '\\s*(?=\\d)', 'ig'))).length)
    throw new Error('Check the amount and its decimal places.');
  const withoutIds = main
    .replace(datePattern, ' ')
    .replace(
      /(?:\b(?:ref(?:erence)?|utr|rrn|txn(?: id)?|transaction id|upi id|a\/c|account|card)\s*(?:no\.?)?[:#-]?\s*|[x*]+)\d{4,}\b/gi,
      ' ',
    )
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?/g, ' ')
    .replace(/\b\d{10,}\b/g, ' ');
  const plain = Array.from(
    withoutIds.matchAll(new RegExp('(?<![\\w.,])(' + number + ')(?!\\w|[.,]\\d)', 'g')),
  ).filter((m) => m[1].length <= 14);
  const matches = amounts.length ? amounts : plain;
  if (!matches.length)
    throw new Error('No payment amount found. Try “Paid ₹350 to Swiggy” or edit the text.');
  const amount = minor(matches[0][1]);
  const yesterday = new Date(today + 'T00:00:00Z');
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const date = /\byesterday\b/i.test(text)
    ? yesterday.toISOString().slice(0, 10)
    : text.match(datePattern)
      ? readDate(text)
      : today;
  return {
    description: main,
    amount,
    date,
    direction: direction(main),
    warning:
      matches.length > 1
        ? 'Multiple amounts found. Check the payment amount.'
        : !date
          ? 'Check the payment date.'
          : undefined,
  };
}

const columns = {
  date: /^(?:txn|transaction|trans|posting|value)?date(?:time)?$/,
  description:
    /^(?:narration|description|transactiondetails|transactiondescription|details|particulars|remarks?|payee|merchant|note|memo)$/,
  debit: /^(?:debit|withdrawal|withdrawals|paidout|dr)(?:amt|amount)?$/,
  credit: /^(?:credit|deposit|deposits|paidin|cr)(?:amt|amount)?$/,
  amount: /^(?:transaction|txn)?(?:amount|amt)$/,
  type: /^(?:type|transactiontype|txntype|direction|drcr|crdr|debitcredit|creditdebit)$/,
  account: /^(?:account|accountname|accountnumber|accountno|acno)$/,
  destination: /^(?:toaccount|destination)$/,
  category: /^category$/,
  currency: /^(?:currency|currencycode)$/,
};
type Column = keyof typeof columns;
export type Statement = { header: string[]; rows: string[][]; indices: Record<Column, number> };
export function readStatement(text: string): Statement {
  const table = parseCsv(text);
  if (table.length < 2)
    throw new Error('Use a CSV statement with column headings and at least one payment.');
  const start = Math.max(
    0,
    table.slice(0, 20).findIndex((r) => r.some((c) => columns.date.test(key(c)))),
  );
  const header = table[start].map((c) => c.trim());
  const rows = table.slice(start + 1);
  if (header.length < 2 || header.length > 100 || rows.length < 1 || rows.length > 500)
    throw new Error('Use a comma-separated statement with 1–500 rows and up to 100 columns.');
  const indices = Object.fromEntries(
    Object.entries(columns).map(([k, re]) => [k, header.findIndex((c) => re.test(key(c)))]),
  ) as Record<Column, number>;
  return { header, rows, indices };
}
function key(header: string) {
  return header
    .toLowerCase()
    .replace(/\b(inr|rs|usd)\b/g, '')
    .replace(/[^a-z]/g, '');
}
export function statementPayments(
  { header, rows, indices }: Statement,
  currency: string,
): Payment[] {
  if (indices.date < 0 || (indices.amount < 0 && indices.credit < 0 && indices.debit < 0))
    throw new Error('Map a date and either an amount or debit and credit columns.');
  const used = Object.values(indices).filter((i) => i >= 0);
  if (new Set(used).size !== used.length) throw new Error('Assign each column only once.');
  const signed = rows.some((r) => r[indices.amount]?.trim().startsWith('-'));
  return rows.map((row, i) => {
    try {
      if (row.length !== header.length)
        throw new Error('The column count does not match the header.');
      const get = (k: Column) => row[indices[k]]?.trim() ?? '';
      const date = readDate(get('date'));
      if (!date) throw new Error('Use a valid day/month/year or YYYY-MM-DD date.');
      if (get('currency') && get('currency').toUpperCase() !== currency)
        throw new Error('Expected ' + currency + ' amounts.');
      const present = (v: string) => !!v && !/^(?:-|0+(?:\.0+)?)$/.test(v);
      const debit = present(get('debit')),
        credit = present(get('credit'));
      if (debit && credit) throw new Error('Both debit and credit are set.');
      const value = debit ? get('debit') : credit ? get('credit') : get('amount');
      currencyCheck(value, currency);
      const n = minor(value);
      const type = get('type').toLowerCase();
      const description = get('description').slice(0, 500);
      checkMessage(description);
      const side = debit
        ? 'out'
        : credit
          ? 'in'
          : type === 'income'
            ? 'in'
            : type === 'expense' || type === 'transfer'
              ? 'out'
              : direction(type + ' ' + value) ||
                (n < 0 ? 'out' : signed ? 'in' : direction(description));
      return {
        description,
        amount: Math.abs(n),
        date,
        direction: side,
        account: get('account'),
        destination: get('destination'),
        category: get('category'),
        type,
      };
    } catch (e) {
      throw new Error('Row ' + (i + 2) + ': ' + (e as Error).message);
    }
  });
}
