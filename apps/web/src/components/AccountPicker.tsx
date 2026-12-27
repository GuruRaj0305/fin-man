import { useState } from 'react';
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
  const { user } = useWorkspace(),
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
  return (
    <>
      <SearchableSelect
        label={label}
        name="account_id"
        options={accounts.map((a) => ({ value: a.id, label: a.name }))}
        value={value}
        onChange={onChange}
        error={error}
        addLabel="Create account"
        onAdd={() => window.open('/accounts?new=1', '_blank', 'noopener,noreferrer')}
        refreshLabel="Refresh accounts"
        refreshing={refreshing}
        onRefresh={() => void refresh()}
      />
      {refreshError && (
        <p className="form-error" role="alert">
          {refreshError}
        </p>
      )}
    </>
  );
}
