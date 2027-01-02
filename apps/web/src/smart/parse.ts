import { currencies, dateSchema, parseCsv, toMinor, paymentReferenceSchema } from '@folio/shared';

export type Source = 'text' | 'screenshot' | 'statement' | 'notification';
export type Payment = {
  description: string;
  reference?: string;
  amounts?: number[];
  party?: string;
  mask?: string;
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
// Only explicitly labelled references. A UPI address, phone number, order ID
// or a bare run of digits is not a bank transaction ID.
const refLabels = [
  /\b(?:utr|rrn|(?:upi|bank)\s*ref(?:erence)?)\s*(?:id|no|number)?\b/i,
  /\b(?:upi|bank)\s*(?:txn|transaction)\s*(?:id|no|number)\b/i,
  /\b(?:(?:transaction|txn)\s*(?:id|no|number|ref(?:erence)?)|ref(?:erence)?(?:\s*(?:id|no|number))?)\b/i,
];
function referenceOf(text: string) {
  for (const label of refLabels) {
    const ids = new Set<string>();
    const re = new RegExp(
      label.source + String.raw`[\s.:#-]*([a-z0-9_-]{6,64})(?![a-z0-9_@-])`,
      'gi',
    );
    for (const match of text.matchAll(re)) {
      const parsed = paymentReferenceSchema.safeParse(match[1]);
      if (parsed.success) ids.add(parsed.data);
    }
    if (ids.size) return ids.size === 1 ? [...ids][0] : undefined;
  }
}

// In a receipt the issuer prefix and the final visible digits belong to
// one identifier. OCR often inserts spaces, dashes or a line break around Xs.
const amountBefore = new RegExp(
  '(?:' + token + '|\\b(?:paid|spent|sent|received|debited|credited|amount))' + '\\s*$',
  'i',
);
// Strip the issuer prefix even if OCR inserted a letter in the ending.
// readEnding only accepts digits, so a damaged ending cannot match a saved account.
const maskedNumber = /(?:\b\d{4,8}[\s-]*)?(?:[x*•●×][ \t-]*){2,24}\s*(\d[\da-z]{0,2}\d)\b/gi;
function normalizeMasks(raw: string) {
  return raw.replace(maskedNumber, (whole: string, ending: string, offset: number) => {
    const prefix = whole.match(/^\d+/)?.[0];
    // Never swallow an explicit amount that happens to precede a masked account.
    const money = prefix && amountBefore.test(raw.slice(0, offset));
    return (money ? prefix + ' ' : '') + 'XX' + ending;
  });
}

export function accountEnding(text: string) {
  return readEnding(normalizeMasks(text));
}
// A UPI handle can mention the payee's bank. If the receipt labels the
// debit section, keep the issuer and ending together across line breaks.
export function paymentAccountText(raw: string) {
  const text = raw.replace(/\S+@\S+/g, ' ');
  const debit = text.split(/\b(?:debited from|paid (?:from|using)|charged to)\b/i, 2)[1];
  return debit === undefined ? text : debit.split(/\b(?:to|at|payee)\b/i, 1)[0];
}
function readEnding(normalized: string) {
  const text = paymentAccountText(normalized);
  const masked = /\bXX(\d{2,4})\b/gi;
  const labelled =
    /\b(?:card|a\/c|acct?|account|ending)(?:\s+(?:no\.?|ending|in|with))*\s*[:#.-]?\s*(?:[x*•●×]\s*)?(\d{4})\b/gi;
  const digits = new Set(Array.from(text.matchAll(masked), (m) => m[1]));
  for (const m of text.matchAll(labelled)) digits.add(m[1]);
  return digits.size === 1 ? [...digits][0] : '';
}

// Preserve line boundaries while looking for the payee. Stop before receipt
// controls, payment metadata or the sender's account.
function paymentParty(text: string, side: Payment['direction']) {
  const prefix =
    side === 'in'
      ? /(?:\bfrom|\bpayer|\bsender|\bby)\s*[:-]?\s+/gi
      : /(?:\bto|\bpayee|\bmerchant|\bat)\s*[:-]?\s+/gi;
  for (const m of text.matchAll(prefix)) {
    const candidate = text
      .slice(m.index! + m[0].length)
      // Sparse OCR sometimes emits the right-aligned total before the name.
      .replace(/^₹[ \t]*[\d,.]+[ \t]*\r?\n\s*/, '')
      .replace(/^[A-Z]{1,2}\s*\n\s*(?=[A-Z][a-z])/, '')
      .split(
        /[\n\r|,;:!?₹@/()]|\s(?:via|using|for|on|by|to|from|at|inr|rs\.?|upi|bank account|a\/c|account|card|ref(?:erence)?|transaction|utr|rrn|txn|paid|sent|debited|credited|payment|completed|successful|cashback|avl|balance|xx+\d*|\d+(?:\.\d+)?)\b/i,
      )[0]
      .replace(/[.\s-]+$/g, '')
      .trim();
    if (
      !candidate ||
      candidate.length > 48 ||
      !/^\p{L}/u.test(candidate) ||
      /^(?:your|my|a|a\/c|ac|account|bank|card|upi|inr|rs|XX+\d*|wallet|cash|debit|credit|pay|view|check|see|download)\b|^.* bank$|[0-9]{4}/i.test(
        candidate,
      )
    )
      continue;
    return candidate;
  }
}

function debitAmount(body: string, paidTo: string) {
  const debit = body.split(/\bdebited from\b\s*[:-]?\s*/i, 2)[1];
  if (!debit) return;
  // Sparse OCR can emit the amount before or after the account, and
  // may read the bank logo as punctuation next to the mask.
  const account = String.raw`(?:[a-z]{2,16}\s+)?(?:[^\w\s]{1,4}[ \t]*)?XX\d[\da-z]{0,2}\d\b`;
  const value =
    new RegExp(String.raw`^${account}\s+(${number})(?!\w|[.,]\d)`, 'i').exec(debit) ??
    new RegExp(String.raw`^(${number})[ \t]*\r?\n\s*${account}`, 'i').exec(debit);
  if (!value || /^\d{10,}$/.test(value[1])) return;
  // PhonePe can show the same ₹ twice, read as X on the payee row and
  // an extra digit on the debit row. Require the remaining digits to agree.
  const paid = new RegExp(String.raw`^[ \t]*X(${number})[ \t]*\r?$`, 'im').exec(paidTo);
  return paid && paid[1] === value[1].slice(1) ? paid : value;
}

// Contrast changes can obscure small print. Retry the original pixels before
// falling back to today's date, guessing an account or losing a reference.
export function needsOriginalReceipt(text: string, confidence: number) {
  try {
    checkMessage(text);
  } catch {
    // Keep any security or payment-status warning for parsePayment to report.
    return false;
  }
  const payee = text.match(
    /\bpaid to\b[\s\S]+?(?=\bbanking name|\btransfer details|\bdebited from)/i,
  )?.[0];
  return (
    confidence < 80 ||
    !/\b(?:transaction|payment) successful\b/i.test(text) ||
    !payee ||
    !/\d/.test(payee) ||
    !/\bdebited from\b/i.test(text) ||
    !readDate(text) ||
    !paymentParty(payee, 'out') ||
    !accountEnding(text) ||
    !referenceOf(text)
  );
}

export function parsePayment(input: string, today: string, currency: string): Payment {
  if (input.length > 12000) throw new Error('Paste one payment at a time.');
  checkMessage(input);
  const reference = referenceOf(input);
  // Filter status bar percentages and promotional lines before classifying
  // direction. A cashback banner must not turn an expense into an income.
  const hasPayment = /\b(paid|sent|debited|spent|transferred|payment successful)\b/i.test(input);
  let body = normalizeMasks(input).replace(/\b\d{1,3}\s*%/g, ' ');
  if (hasPayment) {
    // Strip labelled promotions first, so "Paid ₹350 ⋯ Cashback ₹75" keeps ₹350.
    body = body
      .replace(
        /\b(?:cashback|reward|discount|you saved)\s*(?:of|earned|received)?\s*[:-]?\s*(?:₹|rs\.?|inr)\s*[\d,.]+/gi,
        ' ',
      )
      .replace(/(?:₹|rs\.?|inr)\s*[\d,.]+[ \t]+(?:cashback|reward|discount)\b/gi, ' ');
  }
  const mask = readEnding(body);
  const text = body.replace(/\s+/g, ' ').trim();
  // Never interpret available balance, limit or a UPI reference as the amount.
  const main = text.split(
    /\b(?:(?:avl|avail(?:able)?|closing|total)\.?\s*)?bal(?:ance)?\b|\bavailable limit\b/i,
  )[0];
  currencyCheck(main, currency);
  const amounts = Array.from(main.matchAll(moneyPattern));
  if (amounts.length !== Array.from(main.matchAll(new RegExp(token + '\\s*(?=\\d)', 'ig'))).length)
    throw new Error('Check the amount and its decimal places.');
  // Without a currency glyph, use the paid-to section of a completed receipt.
  // Its transfer details include UPI handles, references and masked numbers.
  const section = body.match(
    /\bpaid to\b([\s\S]+?)\b(?:banking name|transfer details|debited from)\b/i,
  )?.[1];
  const receipt = !!section && /\b(?:transaction|payment) successful\b/i.test(body);
  const withoutIds = (receipt ? section : main)
    .replace(/\bXX\d{2,4}\b/gi, ' ')
    .replace(/(?:^|\n)[^\n]*@[^\n]*/g, (line) => (receipt && section?.includes('\n') ? ' ' : line))
    .replace(datePattern, ' ')
    .replace(
      /\b(?:upi\s*)?(?:ref(?:erence)?|utr|rrn|transaction|txn|order)\s*(?:id|number|no)?[\s.:#-]+[a-z0-9_-]{4,}/gi,
      ' ',
    )
    .replace(/\S+@\S+/g, ' ')
    .replace(
      /(?:\b(?:ref(?:erence)?|utr|rrn|txn(?: id)?|transaction id|upi id|a\/c|account|card)\s*(?:no\.?)?[:#-]?\s*|[x*]+)\d{4,}\b/gi,
      ' ',
    )
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?/g, ' ')
    .replace(/\b\d{10,}\b/g, ' ');
  const plain = Array.from(
    withoutIds.matchAll(new RegExp('(?<![\\w.,])(' + number + ')(?!\\w|[.,]\\d)', 'g')),
  ).filter((m) => m[1].length <= 14);
  // Even if the payee row has a number, check the masked debit row.
  // Keep conflicting unmarked totals for an explicit choice.
  if (receipt && !amounts.length) {
    const debit = debitAmount(body, section);
    if (debit) plain.push(debit);
  }
  const matches = amounts.length ? amounts : plain;
  if (!matches.length)
    throw new Error('No payment amount found. Try “Paid ₹350 to Swiggy” or edit the text.');
  const options = [...new Set(matches.filter((m) => /[1-9]/.test(m[1])).map((m) => minor(m[1])))];
  if (!options.length) throw new Error('Enter a non-zero payment amount.');
  const amount = options[0];
  const side = direction(main);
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
    direction: side,
    reference,
    mask,
    party: paymentParty(body, side),
    amounts: options.length > 1 ? options : undefined,
    warning:
      options.length > 1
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
  reference:
    /^(?:(?:upi|bank)?(?:ref(?:erence)?|utr|rrn|transaction|txn)(?:id|no|number)?|paymentreference)$/,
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
      const reference = paymentReferenceSchema.safeParse(get('reference'));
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
        reference: reference.success ? reference.data : referenceOf(description),
        warning:
          get('reference') && !reference.success
            ? 'Check the transaction ID in this statement.'
            : undefined,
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
