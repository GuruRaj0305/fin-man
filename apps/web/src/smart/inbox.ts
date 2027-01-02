import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { type ActivityInbox, type InboxChange } from '@folio/shared';
import { useWorkspace } from '../App';
import { api, useSave } from '../lib';
import { asTransaction, type Draft } from './suggest';

export function useInbox() {
  const { user, data } = useWorkspace();
  const key = JSON.stringify([user.id, user.created_at, data.currency]);
  const queryKey = ['smart', key];
  const client = useQueryClient();
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      api<ActivityInbox>(
        '/activity/inbox?userId=' + user.id + '&currency=' + data.currency,
        'GET',
        undefined,
        signal,
      ),
    staleTime: 0,
  });
  const inbox = query.data;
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
  function notifyTabs() {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('folio-activity/' + key);
    channel.postMessage('changed');
    channel.close();
  }
  const workspace = { userId: user.id, currency: data.currency };
  async function update(change: InboxChange) {
    if (!inbox) throw new Error('Wait for Smart Activity to load.');
    try {
      const next = await api<ActivityInbox>('/activity/inbox', 'PUT', {
        ...workspace,
        revision: inbox.revision,
        change,
      });
      await client.cancelQueries({ queryKey });
      client.setQueryData<ActivityInbox>(queryKey, (prev) =>
        prev && prev.revision > next.revision ? prev : next,
      );
      notifyTabs();
      return next;
    } catch (e) {
      await client.invalidateQueries({ queryKey });
      throw e;
    }
  }
  function add(drafts: Draft[]) {
    return update({ action: 'add', drafts });
  }
  function remove(ids: string[]) {
    return update({ action: 'remove', ids });
  }
  async function approve(items: Draft[], distinct = false, original?: Draft) {
    if (!items.length || !inbox) throw new Error('Select at least one payment.');
    const byId = new Map(inbox.drafts.map((d) => [d.id, d]));
    if (items.some((d) => JSON.stringify(byId.get(d.id)) !== JSON.stringify(original ?? d)))
      throw new Error('This draft has changed. Reopen it to review the latest version.');
    const identity = { ...workspace, inboxRevision: inbox.revision };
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
      notifyTabs();
    } catch (e) {
      await client.invalidateQueries({ queryKey: ['snapshot', user.id] });
      throw e;
    } finally {
      await client.invalidateQueries({ queryKey });
    }
  }
  return { inbox, failed: query.isError, retry: query.refetch, update, add, remove, approve };
}
