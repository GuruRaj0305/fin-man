import { openDB, type DBSchema } from 'idb';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useWorkspace } from '../App';
import { useSave } from '../lib';
import { asTransaction, emptyMemory, learn, type Memory, type Draft } from './suggest';

type Inbox = { drafts: Draft[]; memory: Memory; learning: boolean };
interface LocalActivity extends DBSchema {
  inboxes: { key: string; value: Inbox };
}
const empty = (): Inbox => ({ drafts: [], memory: emptyMemory(), learning: true });
function open() {
  return openDB<LocalActivity>('folio-activity', 1, {
    upgrade(db) {
      db.createObjectStore('inboxes');
    },
  });
}
async function read(key: string) {
  const db = await open();
  try {
    return (await db.get('inboxes', key)) ?? empty();
  } finally {
    db.close();
  }
}
export function useInbox() {
  const { user, data } = useWorkspace();
  const key = JSON.stringify([user.id, user.created_at, data.currency]);
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['smart', key], queryFn: () => read(key), staleTime: 0 });
  const save = useSave();
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('folio-activity/' + key);
    channel.onmessage = () => {
      void client.invalidateQueries({ queryKey: ['smart', key] });
      void client.invalidateQueries({ queryKey: ['snapshot', user.id] });
    };
    return () => channel.close();
  }, [client, key, user.id]);

  async function update(change: (current: Inbox) => void) {
    const db = await open();
    try {
      const tx = db.transaction('inboxes', 'readwrite');
      const current = (await tx.store.get(key)) ?? empty();
      change(current);
      await tx.store.put(current, key);
      await tx.done;
      client.setQueryData(['smart', key], current);
      if (typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel('folio-activity/' + key);
        channel.postMessage('changed');
        channel.close();
      }
    } finally {
      db.close();
    }
  }
  function add(drafts: Draft[]) {
    return update((inbox) => {
      if (inbox.drafts.length + drafts.length > 1000)
        throw new Error(
          'Review or ignore pending items before adding more. This device holds up to 1,000 drafts.',
        );
      inbox.drafts.unshift(...drafts);
    });
  }
  function remove(ids: string[]) {
    const keys = new Set(ids);
    return update((inbox) => {
      inbox.drafts = inbox.drafts.filter((d) => !keys.has(d.id));
    });
  }
  async function approve(items: Draft[], distinct = false, original?: Draft) {
    if (!items.length) throw new Error('Select at least one payment.');
    const latest = await read(key);
    const byId = new Map(latest.drafts.map((d) => [d.id, d]));
    if (items.some((d) => JSON.stringify(byId.get(d.id)) !== JSON.stringify(original ?? d)))
      throw new Error('Another tab changed the inbox. Refresh Activity.');
    const identity = { userId: user.id, currency: data.currency };
    const d = items[0];
    const capture = { ...identity, id: d.id, reference: d.reference || undefined, distinct };
    const common = { amount: d.amount, date: d.date, account_id: d.account, capture };
    try {
      if (items.length === 1 && d.kind === 'emi') {
        await save.mutateAsync({
          path: '/loans/' + d.related + '/payments',
          body: { ...common, kind: 'emi', interest: d.interest },
        });
      } else if (items.length === 1 && d.kind === 'collection') {
        await save.mutateAsync({
          path: '/loans/' + d.related + '/collections',
          body: { ...common, note: d.note, kind: 'received' },
        });
      } else if (items.length === 1 && d.kind === 'buy') {
        await save.mutateAsync({
          path: '/investments/' + d.related + '/entries',
          body: { date: d.date, amount: d.amount, kind: 'buy', units: d.units || null, capture },
        });
      } else {
        if (items.some((d) => !['expense', 'income', 'transfer', 'refund'].includes(d.kind)))
          throw new Error('Review loan and investment entries individually.');
        await save.mutateAsync({
          path: '/activity/approve',
          body: {
            ...identity,
            items: items.map((row) => ({
              id: row.id,
              reference: row.reference || undefined,
              distinct,
              transaction: asTransaction(row),
            })),
          },
        });
      }
    } catch (e) {
      await client.invalidateQueries({ queryKey: ['snapshot', user.id] });
      throw e;
    }
    const approved = new Set(items.map((d) => d.id));
    await update((inbox) => {
      if (inbox.learning) for (const row of items) learn(inbox.memory, row);
      inbox.drafts = inbox.drafts.filter((d) => !approved.has(d.id));
    });
  }
  return { inbox: query.data, failed: query.isError, update, add, remove, approve };
}
