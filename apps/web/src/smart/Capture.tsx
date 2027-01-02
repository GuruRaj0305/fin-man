import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  FileSpreadsheet,
  Sparkles,
  Upload,
  ShieldCheck,
  ReceiptText,
  Scan,
} from 'lucide-react';
import { Field, Dialog } from '../components/ui';
import { useWorkspace } from '../App';
import { today } from '../lib';
import { activeAccounts, suggestPayments, type Draft, type Memory } from './suggest';
import type { ScreenshotReader, ScanStatus } from './reader';
import { parsePayment, readStatement, statementPayments, type Statement } from './parse';

type Payload = { file?: File; text?: string };
async function receiveShare(id: string, userId: number) {
  if (id === 'login') throw new Error('Sign in, then share the payment again.');
  if (id === 'invalid') throw new Error('Share one payment message, screenshot or CSV at a time.');
  const worker = navigator.serviceWorker?.controller;
  if (!worker) throw new Error('Open the installed app and share the payment again.');
  const channel = new MessageChannel();
  try {
    return await new Promise<Payload>((resolve, reject) => {
      const expired = () => reject(new Error('This share expired. Share the payment again.'));
      const timer = setTimeout(expired, 5000);
      channel.port1.onmessage = (e) => {
        clearTimeout(timer);
        if (!e.data) expired();
        else resolve(e.data);
      };
      worker.postMessage({ type: 'folio-share', id, userId }, [channel.port2]);
    });
  } finally {
    channel.port1.close();
  }
}
const fields = {
  date: 'Date',
  description: 'Description',
  amount: 'Amount',
  type: 'Type or Dr/Cr',
  debit: 'Debit',
  credit: 'Credit',
  account: 'Account',
  destination: 'Destination',
  category: 'Category',
  currency: 'Currency',
  reference: 'Transaction ID',
};

function ScanProgress({ status }: { status: ScanStatus }) {
  return (
    <div className="smart-scan">
      <div className="smart-scan-icon" aria-hidden="true">
        <Scan size={92} strokeWidth={1} />
        <ReceiptText size={46} strokeWidth={1.5} />
      </div>
      <div role="status">{status.label}</div>
      <div className="smart-scan-meter">
        <progress aria-label="Scan progress" max={100} value={status.percent} />
        {status.percent !== undefined && <span aria-hidden="true">{status.percent}%</span>}
      </div>
      <p>
        <ShieldCheck size={16} aria-hidden="true" /> Processed on this device
      </p>
    </div>
  );
}

export function Capture({
  reader,
  statement,
  share,
  memory,
  add,
  onClose,
}: {
  reader: ScreenshotReader;
  statement: boolean;
  share?: string;
  memory: Memory;
  add: (drafts: Draft[]) => Promise<void>;
  onClose: () => void;
}) {
  const { data, current, user } = useWorkspace();
  const [csv, setCSV] = useState<Statement>();
  const [text, setText] = useState('');
  const [screenshot, setScreenshot] = useState<'review' | 'confirmAmount' | 'correct'>();
  const reviewing = screenshot === 'review' || screenshot === 'confirmAmount';
  const [account, setAccount] = useState('');
  const [status, setStatus] = useState<ScanStatus>();
  const [error, setError] = useState('');
  const [filename, setFilename] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController>();
  const accounts = activeAccounts(data);
  const statementAccounts = accounts.filter((a) => a.type !== 'cash');
  const defaultStatement = statementAccounts.length === 1 ? statementAccounts[0].id : '';
  useEffect(() => {
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } })
      .connection;
    if (!statement && !share && !connection?.saveData) reader.warm();
  }, [reader, statement, share]);

  const load = useCallback(
    async (file: File) => {
      controller.current?.abort();
      const job = new AbortController();
      controller.current = job;
      setError('');
      setCSV(undefined);
      setText('');
      setScreenshot(undefined);
      setFilename('');
      try {
        if (file.size > 10 * 1024 * 1024) throw new Error('Choose a file smaller than 10 MB.');
        if (/\.csv$/i.test(file.name) || file.type === 'text/csv') {
          if (file.size > 2 * 1024 * 1024) throw new Error('Choose a CSV smaller than 2 MB.');
          setStatus({ label: 'Reading statement…' });
          const raw = await file.text();
          if (job.signal.aborted) return;
          const parsed = readStatement(raw);
          setCSV(parsed);
          setFilename(file.name);
          if (parsed.indices.account < 0 && defaultStatement)
            setAccount((current) => current || defaultStatement);
        } else {
          if (statement) throw new Error('Choose a CSV statement.');
          setStatus({ label: 'Opening image…' });
          const result = await reader.scan(file, job.signal, setStatus);
          if (job.signal.aborted) return;
          if (!result.text.trim())
            throw new Error('No payment text found. Crop the image or type the details.');
          setText(result.text.slice(0, 12000));
          setFilename(file.name);
          setScreenshot(result.confirmAmount ? 'confirmAmount' : 'review');
        }
      } catch (e) {
        if (!job.signal.aborted)
          setError(
            file.type.startsWith('image/')
              ? 'Could not read the image. Try a clearer PNG, JPEG or WebP, or paste the text.'
              : (e as Error).message,
          );
      } finally {
        if (!job.signal.aborted) setStatus(undefined);
      }
    },
    [defaultStatement, statement, reader],
  );
  const start = useRef<Promise<Payload>>();
  // The worker hands over the payload once, even with Strict Mode effect replays.
  useEffect(() => {
    let active = true;
    if (share) {
      setStatus({ label: 'Opening shared payment…' });
      start.current ??= receiveShare(share, user.id);
      start.current
        .then((value) => {
          if (!active) return;
          if (value.file) void load(value.file);
          else {
            setStatus(undefined);
            setText(value.text ?? '');
          }
        })
        .catch((e) => {
          if (active) {
            setError(e.message);
            setStatus(undefined);
          }
        });
    }
    return () => {
      active = false;
      controller.current?.abort();
    };
  }, [share, user.id, load]);
  // Submit once the scan is in state, using the dialog's normal pending and error handling.
  useEffect(() => {
    if (!reviewing || status) return;
    if (navigator.onLine) fileInput.current?.form?.requestSubmit();
    else setScreenshot('correct');
  }, [reviewing, status]);

  const processing = status ?? (reviewing ? { label: 'Preparing review…' } : undefined);
  function readPayment() {
    const payment = parsePayment(text, today(), data.currency);
    if (screenshot === 'confirmAmount' && !payment.amounts)
      payment.warning ??= 'Check the amount against your receipt.';
    return payment;
  }

  const importing = statement || !!csv;
  const missingMapping =
    csv &&
    (csv.indices.date < 0 ||
      (csv.indices.amount < 0 && csv.indices.debit < 0 && csv.indices.credit < 0));
  return (
    <Dialog
      className={processing ? 'smart-dialog smart-processing' : 'smart-dialog'}
      title={importing ? 'Import statement' : 'Smart Add'}
      submit={
        csv
          ? 'Review ' + csv.rows.length + (csv.rows.length === 1 ? ' payment' : ' payments')
          : 'Review payment'
      }
      showCancel={false}
      onClose={onClose}
      submitDisabled={!!status || (importing ? !csv : !text.trim())}
      onSubmit={async () => {
        setError('');
        if (csv && !account && csv.indices.account < 0)
          throw new Error('Choose the account for this statement.');
        try {
          const payments = csv ? statementPayments(csv, data.currency) : [readPayment()];
          await add(
            suggestPayments(
              payments,
              csv ? 'statement' : screenshot ? 'screenshot' : 'text',
              data,
              current.loans,
              memory,
              csv ? account : undefined,
            ),
          );
        } catch (error) {
          if (screenshot) setScreenshot('correct');
          throw error;
        }
      }}
    >
      {processing && <ScanProgress status={processing} />}
      {!importing && !processing && (
        <Field label="Payment message or sentence">
          <textarea
            rows={4}
            maxLength={12000}
            value={text}
            onPaste={(e) => {
              const file = e.clipboardData.files[0];
              if (!file?.type.startsWith('image/')) return;
              e.preventDefault();
              void load(file);
            }}
            onChange={(e) => {
              setText(e.target.value);
              setError('');
            }}
            placeholder="Paid ₹350 to Swiggy from HDFC yesterday"
          />
        </Field>
      )}
      <label className="smart-upload">
        {importing ? <FileSpreadsheet size={21} /> : <Camera size={21} />}
        <span>
          {filename || (importing ? 'Choose CSV statement' : 'Read a payment screenshot')}
        </span>
        <Upload size={17} />
        <input
          ref={fileInput}
          type="file"
          aria-label={importing ? 'Choose CSV statement' : 'Choose payment screenshot'}
          disabled={!!status}
          accept={importing ? '.csv,text/csv' : 'image/png,image/jpeg,image/webp'}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (file) void load(file);
          }}
        />
      </label>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {importing && !processing && (
        <p className="hint">
          Use a bank or card CSV with up to 500 payments. Dates use day/month/year or YYYY-MM-DD.
          Amounts are in {data.currency}.
        </p>
      )}
      {csv && (
        <details className="smart-columns" open={!!missingMapping}>
          <summary>
            {missingMapping ? 'Map statement columns' : 'Check detected columns'} ·{' '}
            {csv.rows.length} rows
          </summary>
          <div className="form-grid">
            {(Object.keys(fields) as Array<keyof typeof fields>).map((k) => (
              <Field key={k} label={fields[k]}>
                <select
                  value={csv.indices[k]}
                  onChange={(e) =>
                    setCSV({ ...csv, indices: { ...csv.indices, [k]: Number(e.target.value) } })
                  }
                >
                  <option value={-1}>Unused</option>
                  {csv.header.map((cell, i) => (
                    <option key={i} value={i}>
                      {cell || 'Column ' + (i + 1)}
                    </option>
                  ))}
                </select>
              </Field>
            ))}
          </div>
        </details>
      )}
      {importing && !processing && (
        <Field label="Statement account">
          <select value={account} onChange={(e) => setAccount(e.target.value)}>
            <option value="">
              {csv && csv.indices.account >= 0 ? 'Use the account column' : 'Choose account'}
            </option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      {!processing && (
        <p className="smart-privacy">
          <ShieldCheck size={17} /> Files and messages are read on this device. Your workspace saves
          drafts and learns merchant categories and account endings from payments you approve. Never
          paste a PIN or OTP.
        </p>
      )}
    </Dialog>
  );
}

export function SmartActions({ open }: { open: (mode: 'text' | 'statement') => void }) {
  return (
    <div className="smart-actions">
      <button type="button" onClick={() => open('text')}>
        <Sparkles size={16} />
        Smart Add
      </button>
      <button type="button" onClick={() => open('statement')}>
        <FileSpreadsheet size={16} />
        Import statement
      </button>
    </div>
  );
}
