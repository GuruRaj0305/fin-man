import { Step, useFlow } from './EntryFlow';
import { Choices } from './QuickControls';
import { useLayoutEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Account, Dataset } from '@folio/shared';
import { useWorkspace } from '../App';
import { api } from '../lib';
import { SearchableSelect } from './SearchableSelect';

export function AccountPicker({
  accounts,
  label,
  value,
  onChange,
  error,
}: {
  accounts: Account[];
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  const flow = useFlow();
  const { user, data } = useWorkspace(),
    qc = useQueryClient(),
    [refreshing, setRefreshing] = useState(false),
    [refreshError, setRefreshError] = useState('');
  async function refresh() {
    setRefreshing(true);
    setRefreshError('');
    try {
      await qc.cancelQueries({ queryKey: ['snapshot', user.id] });
      const latest = await api<Dataset>('/snapshot');
      qc.setQueryData(['snapshot', user.id], latest);
    } catch (error) {
      setRefreshError((error as Error).message);
    } finally {
      setRefreshing(false);
    }
  }
  const only = accounts.length === 1 ? accounts[0] : undefined;
  useLayoutEffect(() => {
    if (flow && only && only.id !== value) onChange(only.id);
  }, [flow, only, value, onChange]);
  const choosing = flow?.active === 'account';
  const recent = useMemo(() => {
    if (!choosing) return [];
    const sorted = [...data.transactions].sort((a, b) => b.created_at.localeCompare(a.created_at));
    return Array.from(new Set(sorted.map((t) => t.account_id))).slice(0, 3);
  }, [data.transactions, choosing]);
  const field = {
    label,
    name: 'account_id',
    options: accounts.map((a) => ({ value: a.id, label: a.name, accountType: a.type })),
    value,
    onChange,
    error,
    addLabel: 'Create account',
    onAdd: () => window.open('/accounts?new=1', '_blank', 'noopener,noreferrer'),
    refreshLabel: 'Refresh accounts',
    refreshing,
    onRefresh: () => void refresh(),
  };
  const selected = accounts.find((a) => a.id === value);
  return (
    <>
      {!flow ? (
        <SearchableSelect {...field} />
      ) : (
        <Step id={only ? 'review' : 'account'} label={label} summary={selected?.name} auto>
          <input type="hidden" name="account_id" value={value} />
          {only ? (
            <div className="quick-row">
              <span>{label}</span>
              <strong>{only.name}</strong>
            </div>
          ) : (
            choosing && (
              <>
                <h3 className="entry-question">{label}</h3>
                <Choices
                  field={field}
                  recent={recent}
                  choose={(id) => {
                    onChange(id);
                    flow.next();
                  }}
                />
              </>
            )
          )}
        </Step>
      )}
      {refreshError && (
        <p className="form-error" role="alert">
          {refreshError}
        </p>
      )}
    </>
  );
}
