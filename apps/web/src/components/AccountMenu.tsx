import { useEffect, useId, useRef, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { ChevronDown, LogOut, Settings, UserRound } from 'lucide-react';
import type { User } from '@folio/shared';
import { api } from '../lib';

export const accountLinks = [
  { to: '/profile', label: 'Profile', icon: UserRound },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export function AccountMenu({ user }: { user: User }) {
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const logout = useMutation({
    networkMode: 'always',
    mutationFn: () => api('/auth/logout', 'POST', {}),
    onSuccess: () => window.dispatchEvent(new Event('session-expired')),
  });

  useEffect(() => {
    if (!open) return;
    function closeOutside(event: Event) {
      if (event.target instanceof Node && !container.current?.contains(event.target))
        setOpen(false);
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('focusin', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  const initial = Array.from(user.name)[0]?.toUpperCase();

  return (
    <div className="account-menu" ref={container}>
      <button
        type="button"
        className="account-trigger"
        data-tour="profile"
        ref={trigger}
        aria-label="Account menu"
        title={`Account menu for ${user.name}`}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen(!open)}
      >
        <span className="user-avatar">{initial}</span>
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {open && (
        <div id={panelId} className="account-panel" role="group" aria-label="Account actions">
          <div className="account-identity">
            <strong>{user.name}</strong>
            <small>{user.role === 'admin' ? 'Administrator' : 'User'}</small>
          </div>
          {accountLinks.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to}>
              <Icon size={17} /> {label}
            </NavLink>
          ))}
          <button
            type="button"
            className="sign-out"
            disabled={logout.isPending}
            onClick={() => logout.mutate()}
          >
            <LogOut size={17} /> {logout.isPending ? 'Signing out…' : 'Sign out'}
          </button>
          {logout.error && (
            <p role="alert" className="form-error">
              {logout.error.message}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
