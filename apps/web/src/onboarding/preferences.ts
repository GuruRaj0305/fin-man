import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { AuthStatus, Onboarding } from '@folio/shared';
import { useWorkspace } from '../App';
import { api } from '../lib';

export function useOnboarding() {
  const { user } = useWorkspace();
  const client = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: (preferences: Onboarding) =>
      api<Onboarding>('/profile/onboarding', 'PUT', preferences),
    onSuccess: async (onboarding) => {
      await client.cancelQueries({ queryKey: ['auth'] });
      client.setQueryData<AuthStatus>(['auth'], (status) =>
        status?.user?.id === user.id ? { ...status, user: { ...status.user, onboarding } } : status,
      );
    },
  });
}
