import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, LogOut, MonitorSmartphone, Pencil, ShieldCheck } from 'lucide-react';
import type { AuthStatus, SessionSummary } from '@folio/shared';
import { useWorkspace } from '../App';
import { ProfileLines } from '../components/ProfileLines';
import { Field, PageHeading } from '../components/ui';
import { api } from '../lib';

function PersonalDetails() {
  const { user } = useWorkspace();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<string | null>(null);
  const save = useMutation({
    networkMode: 'always',
    mutationFn: (name: string) => api<{ name: string }>('/profile', 'PUT', { name }),
    onSuccess: async ({ name }) => {
      await qc.cancelQueries({ queryKey: ['auth'] });
      qc.setQueryData<AuthStatus>(['auth'], (current) =>
        current?.user?.id === user.id ? { ...current, user: { ...current.user, name } } : current,
      );
      void qc.invalidateQueries({ queryKey: ['admin-users'] });
      setDraft(null);
    },
  });
  return (
    <section className="profile-identity" aria-label="Personal details">
      <ProfileLines />
      <span className="user-avatar" aria-hidden="true">
        {Array.from(user.name)[0]?.toUpperCase()}
      </span>
      {draft === null ? (
        <>
          <div className="profile-name">
            <h2>{user.name}</h2>
            <p>
              <span>{user.role === 'admin' ? 'Administrator' : 'User'}</span>
              <span>
                Member since{' '}
                {new Date(user.created_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}
              </span>
            </p>
            {save.isSuccess && <small role="status">Name updated.</small>}
          </div>
          <button
            className="btn profile-edit"
            onClick={() => {
              save.reset();
              setDraft(user.name);
            }}
          >
            <Pencil size={16} /> Edit name
          </button>
        </>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (draft.trim() && !save.isPending) save.mutate(draft.trim());
          }}
        >
          <Field label="Display name" error={save.error?.message}>
            <input
              autoFocus
              autoComplete="name"
              required
              maxLength={120}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              disabled={save.isPending}
            />
          </Field>
          <div className="settings-buttons">
            <button
              className="btn profile-edit"
              disabled={
                !draft.trim() || draft.trim() === user.name || save.isPending || !navigator.onLine
              }
            >
              {save.isPending ? 'Saving…' : 'Save name'}
            </button>
            <button
              type="button"
              className="btn secondary"
              disabled={save.isPending}
              onClick={() => setDraft(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

export function ProfilePage() {
  const { user } = useWorkspace();
  const qc = useQueryClient();
  const sessionKey = ['profile-sessions', user.id];
  const sessions = useQuery({
    queryKey: sessionKey,
    queryFn: () => api<SessionSummary>('/profile/sessions'),
    staleTime: 0,
    refetchInterval: 30000,
  });
  const logout = useMutation({
    networkMode: 'always',
    mutationFn: (scope: 'others' | 'all') => api(`/auth/logout-${scope}`, 'POST', {}),
    onSuccess: async (_, scope) => {
      if (scope === 'all') {
        window.dispatchEvent(new Event('session-expired'));
        return;
      }
      void qc.invalidateQueries({ queryKey: ['admin-users'] });
      await qc.invalidateQueries({ queryKey: sessionKey });
    },
  });
  const lastLogin = sessions.data?.last_login_at ?? user.last_login_at;
  const otherSessions = sessions.data?.other_sessions;

  return (
    <div className="profile-page">
      <PageHeading eyebrow="YOUR ACCOUNT" title="Profile" />
      <PersonalDetails />
      <div className="profile-grid">
        <section className="panel">
          <h2>
            <ShieldCheck size={21} /> Sign-in & security
          </h2>
          <dl className="profile-details">
            <div>
              <dt>Mobile number</dt>
              <dd>
                +91 {user.mobile}
                <span className="profile-verified">
                  <BadgeCheck size={16} /> Verified
                </span>
              </dd>
            </div>
            <div>
              <dt>Sign-in method</dt>
              <dd>Mobile OTP</dd>
            </div>
            <div>
              <dt>Last sign-in</dt>
              <dd>
                {lastLogin
                  ? new Date(lastLogin).toLocaleString('en-IN', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })
                  : 'Not recorded'}
              </dd>
            </div>
          </dl>
        </section>
        <section className="panel profile-sessions">
          <h2>
            <MonitorSmartphone size={21} /> Active sessions
          </h2>
          {!navigator.onLine ? (
            <p className="muted">Connect to check your active sessions.</p>
          ) : sessions.isError ? (
            <p role="alert" className="form-error">
              {sessions.error.message}
              <button className="text-btn" onClick={() => void sessions.refetch()}>
                Retry
              </button>
            </p>
          ) : (
            <p className="muted" role="status">
              {otherSessions === undefined
                ? 'Checking sessions…'
                : otherSessions === 0
                  ? 'This is your only active session.'
                  : `You’re signed in here and in ${otherSessions} other ${otherSessions === 1 ? 'session' : 'sessions'}.`}
            </p>
          )}
          {logout.error && (
            <p className="form-error" role="alert">
              {logout.error.message}
            </p>
          )}
          <p className="hint">After signing out, you’ll need a new code to sign in again.</p>
          <div className="settings-buttons">
            {!!otherSessions && (
              <button
                className="btn secondary"
                disabled={logout.isPending || !navigator.onLine}
                onClick={() => logout.mutate('others')}
              >
                Sign out other sessions
              </button>
            )}
            <button
              className="btn profile-logout"
              disabled={logout.isPending || !navigator.onLine}
              onClick={() => logout.mutate('all')}
            >
              <LogOut size={16} /> Log out everywhere
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
