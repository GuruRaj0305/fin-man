import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, BadgeCheck, Check, Loader2, UserRound } from 'lucide-react';
import { Brand, productName, SmartSiteNotice } from '../components/Brand';
import { ProfileLines } from '../components/ProfileLines';
import { api, ApiError } from '../lib';
import './WorkspaceSetup.css';

type SetupProps = {
  mobile: string;
  ticket: string;
  onChangeNumber: () => void;
  onComplete: () => Promise<void>;
};

export function WorkspaceSetup({ mobile, ticket, onChangeNumber, onComplete }: SetupProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const displayName = name.trim();
  const expired = error instanceof ApiError && error.status === 401;

  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, []);

  async function createWorkspace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || expired) return;
    if (!displayName) {
      setInvalid(true);
      input.current?.focus();
      return;
    }
    setPending(true);
    setError(null);
    try {
      await api('/auth/register', 'POST', { mobile, ticket, name: displayName });
      await onComplete();
    } catch (err) {
      setError(err as Error);
      setPending(false);
    }
  }

  return (
    <div className="workspace-setup">
      <header className="setup-header">
        <Brand />
        <ol aria-label="Account setup progress">
          <li>
            <span>
              <Check size={16} aria-hidden="true" />
            </span>
            Mobile<span className="sr-only"> verified</span>
          </li>
          <li aria-current="step">
            <span>2</span> Profile
          </li>
        </ol>
      </header>
      <main>
        <SmartSiteNotice />
        <h1 ref={heading} tabIndex={-1}>
          Welcome to {productName}.
        </h1>
        <p>Add your name to finish setting up your workspace.</p>
        <div className="setup-card">
          <div className="profile-identity setup-preview" aria-hidden="true">
            <ProfileLines />
            <span className="user-avatar">
              {Array.from(displayName)[0]?.toUpperCase() || (
                <UserRound size={29} strokeWidth={1.6} />
              )}
            </span>
            <div>
              <strong dir="auto">{displayName || 'Your profile'}</strong>
              <span>Personal workspace</span>
            </div>
          </div>
          <form noValidate onSubmit={createWorkspace}>
            <div className="field">
              <label htmlFor="setup-name">Your name</label>
              <input
                id="setup-name"
                name="name"
                ref={input}
                autoComplete="name"
                required
                maxLength={120}
                placeholder="Enter your name"
                value={name}
                disabled={pending || expired}
                aria-invalid={invalid}
                aria-describedby="setup-name-help"
                onChange={(event) => {
                  setName(event.target.value);
                  setInvalid(false);
                }}
              />
              {invalid ? (
                <p id="setup-name-help" className="form-error" role="alert">
                  Enter your name to continue.
                </p>
              ) : (
                <small id="setup-name-help">You can change this later in Profile.</small>
              )}
            </div>
            <div className="setup-mobile">
              <div>
                <span>+91 {mobile}</span>
                {!expired && (
                  <span className="profile-verified">
                    <BadgeCheck size={16} /> Verified
                  </span>
                )}
              </div>
              <button
                type="button"
                className="text-btn"
                disabled={pending}
                onClick={onChangeNumber}
              >
                Change number
              </button>
            </div>
            {error && (
              <p className="form-error" role="alert">
                {error.message}
              </p>
            )}
            {expired ? (
              <button type="button" className="btn primary" onClick={onChangeNumber}>
                Verify number again <ArrowRight size={19} />
              </button>
            ) : (
              <button className="btn primary" disabled={pending || !navigator.onLine}>
                {pending ? (
                  <>
                    <Loader2 className="spin" size={19} /> Creating workspace…
                  </>
                ) : (
                  <>
                    Create my workspace <ArrowRight size={19} />
                  </>
                )}
              </button>
            )}
          </form>
        </div>
      </main>
    </div>
  );
}
