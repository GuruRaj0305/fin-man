import { createContext, useContext, useEffect, useRef, useState, type FormEvent } from 'react';
import { NavLink, Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRegisterSW } from 'virtual:pwa-register/react';
import {
  LayoutDashboard,
  ArrowLeftRight,
  WalletCards,
  CreditCard,
  Landmark,
  Sprout,
  Flag,
  ChartNoAxesCombined,
  SlidersHorizontal,
  Moon,
  Sun,
  Menu,
  X,
  Plus,
  ShieldCheck,
  ArrowUpRight,
  WifiOff,
  Download,
  Loader2,
  Users,
} from 'lucide-react';
import {
  mobileSchema,
  type OtpChannel,
  type OtpChallenge,
  type OtpResult,
  type Dataset,
  type AuthStatus,
} from '@folio/shared';
import { api, useSnapshot, useOverview, today, type Overview } from './lib';
import { Loading, ErrorState } from './components/ui';
import { Brand, productName, SmartSiteNotice } from './components/Brand';
import { WorkspaceSetup } from './pages/WorkspaceSetup';
import { FirstSteps } from './onboarding/FirstSteps';
import { isEmptyWorkspace } from './onboarding/checklist';
import { AccountMenu, accountLinks } from './components/AccountMenu';
import { TransactionDialog } from './components/forms';
import { Dashboard } from './pages/Dashboard';
import { Transactions } from './pages/Transactions';
import { Accounts, Loans, LoanDetail } from './pages/Accounts';
import { CreditCards } from './pages/CreditCards';
import { AccountDetail } from './pages/AccountDetail';
import { Investments, InvestmentDetail } from './pages/Investments';
import { Goals, Budgets } from './pages/Planning';
import { Reports } from './pages/Reports';
import { ProfilePage } from './pages/Profile';
import { SettingsPage } from './pages/Settings';
import { AdminUsers } from './pages/AdminUsers';
import { Connections } from './pages/Connections';
import { PersonalLoans, PersonalLoanDetail } from './pages/PersonalLoans';
import { CurrencyContext } from './currency';
import { CompanionSync } from './smart/Companion';
import { bindPhone, native } from './smart/companion';

type Workspace = {
  user: NonNullable<AuthStatus['user']>;
  data: Dataset;
  view: Overview;
  current: Overview;
  month: string;
  setMonth: (v: string) => void;
  theme: string;
  setTheme: (v: string) => void;
};
const WorkspaceContext = createContext<Workspace | null>(null);
export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error('Workspace is unavailable');
  return context;
}
const nav = [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/transactions', label: 'Transactions', icon: ArrowLeftRight },
  { to: '/accounts', label: 'Accounts', icon: WalletCards },
  { to: '/cards', label: 'Credit cards', icon: CreditCard },
  { to: '/loans', label: 'Loans', icon: Landmark },
  { to: '/investments', label: 'Investments', icon: Sprout },
  { to: '/goals', label: 'Savings goals', icon: Flag },
  { to: '/budgets', label: 'Budgets', icon: SlidersHorizontal },
  { to: '/reports', label: 'Reports', icon: ChartNoAxesCombined },
  ...accountLinks,
];
export function App() {
  const qc = useQueryClient(),
    auth = useQuery({
      queryKey: ['auth'],
      queryFn: () => api<AuthStatus>('/auth/status'),
      retry: false,
    }),
    [online, setOnline] = useState(navigator.onLine);
  const [theme, setTheme] = useState(localStorage.getItem('folio-theme') ?? 'system');
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)'),
      apply = () =>
        document.documentElement.classList.toggle(
          'dark',
          theme === 'dark' || (theme === 'system' && media.matches),
        );
    apply();
    media.addEventListener('change', apply);
    localStorage.setItem('folio-theme', theme);
    return () => media.removeEventListener('change', apply);
  }, [theme]);
  useEffect(() => {
    const on = () => setOnline(true),
      off = () => setOnline(false),
      expired = () => {
        qc.setQueryData<AuthStatus>(['auth'], (previous) =>
          previous ? { ...previous, authenticated: false, user: null } : previous,
        );
        qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
      };
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    window.addEventListener('session-expired', expired);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
      window.removeEventListener('session-expired', expired);
    };
  }, [qc]);
  useEffect(() => {
    if (auth.data && !auth.data.user?.mobile) bindPhone('');
  }, [auth.data]);
  const {
    needRefresh: [refresh, setRefresh],
    updateServiceWorker,
  } = useRegisterSW();
  return (
    <>
      {!online && (
        <div className="offline-banner" role="status">
          <WifiOff size={16} /> You’re offline. Previously loaded information is read-only; connect
          to save changes.
        </div>
      )}
      {refresh && (
        <div className="update-banner">
          A fresh version of {productName} is ready.
          <button onClick={() => void updateServiceWorker(true)}>Update app</button>
          <button aria-label="Dismiss update" onClick={() => setRefresh(false)}>
            <X size={15} />
          </button>
        </div>
      )}
      {auth.isPending ? (
        <Loading />
      ) : auth.isError ? (
        <div className="auth-error">
          <Brand />
          <ErrorState
            error={
              online
                ? auth.error
                : new Error(
                    'Your app shell is available offline. Connect to sign in and load your finances.',
                  )
            }
            retry={() => void auth.refetch()}
          />
        </div>
      ) : auth.data.authenticated && auth.data.user?.mobile ? (
        <WorkspaceApp
          key={auth.data.user.id}
          user={auth.data.user}
          theme={theme}
          setTheme={setTheme}
        />
      ) : (
        <Auth key={auth.data.user?.id ?? 'guest'} status={auth.data} />
      )}
    </>
  );
}
const channelNames = { whatsapp: 'WhatsApp', sms: 'SMS' };

function Auth({ status }: { status: AuthStatus }) {
  const { pathname } = useLocation(),
    navigate = useNavigate(),
    qc = useQueryClient();
  const [mobile, setMobile] = useState(''),
    [preferred, setPreferred] = useState<OtpChannel>(),
    [code, setCode] = useState(''),
    [challenge, setChallenge] = useState<OtpChallenge>(),
    [ticket, setTicket] = useState(''),
    [resendAt, setResendAt] = useState(0),
    [seconds, setSeconds] = useState(0),
    [error, setError] = useState(''),
    [pending, setPending] = useState(false);
  const linking = status.user !== null;
  const channels = status.otp_channels;
  const channel = preferred && channels?.includes(preferred) ? preferred : channels?.[0];
  const unavailable = channels?.length === 0 && !challenge;
  // The single-use registration ticket stays in memory and is discarded on Back.
  useEffect(() => {
    if (pathname !== '/welcome') setTicket('');
  }, [pathname]);
  useEffect(() => {
    if (!resendAt) return;
    const timer = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
      setSeconds(left);
      if (!left) window.clearInterval(timer);
    }, 500);
    return () => window.clearInterval(timer);
  }, [resendAt]);
  function restart() {
    setError('');
    setCode('');
    setChallenge(undefined);
    setResendAt(0);
    setSeconds(0);
  }
  async function send() {
    const number = mobileSchema.safeParse(mobile);
    if (!number.success) throw new Error('Enter a valid 10-digit Indian mobile number.');
    const result = await api<OtpChallenge>('/auth/otp/request', 'POST', {
      mobile: number.data,
      channel,
    });
    setMobile(number.data);
    setChallenge(result);
    setCode('');
    setSeconds(result.resend_after);
    setResendAt(Date.now() + result.resend_after * 1000);
  }
  async function perform(task: () => Promise<void>) {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      await task();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPending(false);
    }
  }
  async function refresh() {
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
    await qc.invalidateQueries({ queryKey: ['auth'] });
    navigate('/', { replace: true });
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (unavailable) return;
    void perform(async () => {
      if (!challenge) return send();
      const result = await api<OtpResult>('/auth/otp/verify', 'POST', {
        mobile,
        challenge_id: challenge.challenge_id,
        code,
      });
      if ('ticket' in result) {
        restart();
        setTicket(result.ticket);
        navigate('/welcome');
      } else await refresh();
    });
  }
  if (pathname === '/welcome') {
    if (!ticket || linking) return <Navigate to="/" replace />;
    return (
      <WorkspaceSetup
        mobile={mobile}
        ticket={ticket}
        onChangeNumber={() => navigate('/', { replace: true })}
        onComplete={refresh}
      />
    );
  }
  return (
    <main className="auth-layout">
      <section className="auth-story">
        <Brand />
        <div>
          <span className="pill light">A LITTLE CLARITY GOES A LONG WAY</span>
          <h1>
            Your money.
            <br />
            Your pace.
            <br />
            <em>Your future.</em>
          </h1>
          <p>
            A quiet place to see the whole picture.
            <br />
            Spend thoughtfully. Save with purpose.
            <br />
            Watch the little things grow.
          </p>
          <div className="auth-art" aria-hidden="true">
            <div className="art-bar b1" />
            <div className="art-bar b2" />
            <div className="art-bar b3" />
            <div className="art-bar b4" />
            <div className="art-circle">
              <Sprout size={45} strokeWidth={1.3} />
            </div>
            <span>Small steps. Lasting growth.</span>
          </div>
        </div>
        <span className="auth-foot">
          <ShieldCheck size={16} /> Private by design. Entirely yours.
        </span>
      </section>
      <section className="auth-form-side">
        <div className="auth-mobile-brand">
          <Brand />
        </div>
        <form className="auth-form" onSubmit={submit}>
          <SmartSiteNotice />
          {unavailable ? (
            <>
              <div className="eyebrow">{productName}</div>
              <h2>Sign-in is temporarily unavailable</h2>
              <p role="status">We’re setting up mobile verification. Please try again later.</p>
              <button
                className="btn secondary"
                type="button"
                onClick={() => void qc.invalidateQueries({ queryKey: ['auth'] })}
              >
                Check again
              </button>
            </>
          ) : (
            <>
              <div className="eyebrow">{linking ? 'ACCOUNT UPDATE' : 'SECURE SIGN-IN'}</div>
              <h2>
                {challenge
                  ? 'Enter your OTP'
                  : linking
                    ? 'Link your mobile'
                    : status.needs_setup
                      ? 'Set up ' + productName
                      : 'Sign in to ' + productName}
              </h2>
              <p aria-live="polite">
                {challenge
                  ? challenge.delivery === 'console'
                    ? `Your code for +91 ${mobile} is in the local API terminal. It expires in ${challenge.expires_in / 60} minutes.`
                    : `We sent a six-digit code to +91 ${mobile}${challenge.delivery === 'test' ? '' : ' via ' + channelNames[challenge.delivery]}. It expires in ${challenge.expires_in / 60} minutes.`
                  : linking
                    ? `Verify a mobile number to keep using ${status.user?.name}’s workspace. This signs out other devices.`
                    : channels?.length === 1 && channel
                      ? `We’ll send a code via ${channelNames[channel]} to sign you in or create your account.`
                      : 'Use your mobile number to sign in or create a new account.'}
              </p>
              {challenge ? (
                <label className="field">
                  <span>One-time code</span>
                  <input
                    key={challenge.challenge_id}
                    className="otp-code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    required
                    pattern="[0-9]{6}"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="000000"
                  />
                </label>
              ) : (
                <div className="field">
                  <label htmlFor="sign-in-mobile">Mobile number</label>
                  <div className="auth-mobile-input">
                    <span aria-hidden="true">+91</span>
                    <input
                      id="sign-in-mobile"
                      name="mobile"
                      type="tel"
                      autoComplete="tel-national"
                      inputMode="tel"
                      required
                      value={mobile}
                      onChange={(e) => setMobile(e.target.value)}
                      maxLength={24}
                      placeholder="10-digit mobile number"
                    />
                  </div>
                </div>
              )}
              {!challenge && channels && channels.length > 1 && (
                <fieldset className="otp-channels" disabled={pending}>
                  <legend>Send code via</legend>
                  {channels.map((option) => (
                    <label key={option}>
                      <input
                        type="radio"
                        name="channel"
                        value={option}
                        checked={channel === option}
                        onChange={() => {
                          setPreferred(option);
                          setError('');
                        }}
                      />
                      {channelNames[option]}
                    </label>
                  ))}
                </fieldset>
              )}
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
              <button
                className="btn primary auth-submit"
                disabled={pending || !navigator.onLine || (!!challenge && code.length !== 6)}
              >
                {pending ? (
                  <>
                    <Loader2 size={18} className="spin" /> Please wait…
                  </>
                ) : challenge ? (
                  linking ? (
                    'Verify and link'
                  ) : (
                    'Verify OTP'
                  )
                ) : (
                  'Send OTP'
                )}
                <ArrowUpRight size={18} />
              </button>
            </>
          )}
          <div className="auth-options">
            {challenge && (
              <button
                className="text-btn"
                type="button"
                disabled={pending || !!seconds || !navigator.onLine}
                onClick={() => void perform(send)}
              >
                {seconds ? `Resend OTP in ${seconds}s` : 'Resend OTP'}
              </button>
            )}
            {challenge && (
              <button className="text-btn" type="button" disabled={pending} onClick={restart}>
                {channels && channels.length > 1
                  ? 'Change number or delivery method'
                  : 'Change number'}
              </button>
            )}
            {linking && (
              <button
                className="text-btn"
                type="button"
                disabled={pending}
                onClick={() =>
                  void perform(async () => {
                    await api('/auth/logout', 'POST', {});
                    restart();
                    await refresh();
                  })
                }
              >
                Sign out
              </button>
            )}
          </div>
          <div className="auth-reassurance">
            <ShieldCheck size={16} />
            <span>
              {challenge
                ? 'Keep this code private. Folio will never ask you to share it.'
                : 'Your financial records stay private to your account.'}
            </span>
          </div>
        </form>
        <span className="auth-bottom">A more considered relationship with money.</span>
      </section>
    </main>
  );
}
function WorkspaceApp({
  user,
  theme,
  setTheme,
}: {
  user: Workspace['user'];
  theme: string;
  setTheme: (v: string) => void;
}) {
  const snapshot = useSnapshot(user.id),
    [month, setMonth] = useState(today().slice(0, 7)),
    overview = useOverview(month, user.id),
    current = useOverview(today().slice(0, 7), user.id),
    [drawer, setDrawer] = useState(false),
    [quick, setQuick] = useState<'guided' | 'form' | null>(null),
    [install, setInstall] = useState<Event | null>(null);
  const location = useLocation(),
    qc = useQueryClient();
  // The picker handles failed attempts to return to this month. Pages that
  // depend on current balances still require a successful current overview.
  const browsingMonths = ['/', '/budgets', '/reports'].includes(location.pathname);
  const activity = useQuery({
    queryKey: ['social-activity', user.id],
    queryFn: () =>
      api<{ version: number; connections: number; loans: number; today: string }>(
        '/social/activity',
      ),
    refetchInterval: 10000,
  });
  const revision = useRef<string | null>(null);
  useEffect(() => {
    const version = activity.data?.version;
    if (version === undefined) return;
    const signature = `${activity.data?.today}:${version}`;
    if (revision.current !== null && revision.current !== signature) {
      for (const key of [
        'connections',
        'personal-loans',
        'personal-loan',
        'snapshot',
        'overview',
        'account-details',
        'transactions',
        'reports',
      ])
        void qc.invalidateQueries({ queryKey: [key] });
    }
    revision.current = signature;
  }, [activity.data?.version, activity.data?.today, qc]);
  useEffect(() => {
    setDrawer(false);
    window.scrollTo(0, 0);
  }, [location.pathname]);
  useEffect(() => {
    const handler = (event: Event) => {
      event.preventDefault();
      setInstall(event);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);
  const name =
    nav.find((n) => (n.to === '/' ? location.pathname === '/' : location.pathname.startsWith(n.to)))
      ?.label ??
    (location.pathname.startsWith('/personal-loans')
      ? 'Lent & borrowed'
      : location.pathname === '/connections'
        ? 'Connections'
        : location.pathname === '/admin/users'
          ? 'Admin monitor'
          : 'Overview');
  const workspace = snapshot.data &&
    overview.data &&
    current.data && {
      user,
      data: snapshot.data,
      view: overview.data,
      current: current.data,
      month,
      setMonth,
      theme,
      setTheme,
    };
  const editingSetup = location.pathname === '/get-started';
  const stage = user.onboarding?.stage;
  const inSetup = stage === 'interests' || stage === 'account';
  const [deferred, setDeferred] = useState(false);
  useEffect(() => {
    // The first account advances setup in the same database transaction.
    if (inSetup && snapshot.data?.accounts.length) {
      void qc.invalidateQueries({ queryKey: ['auth'] });
    }
  }, [inSetup, snapshot.data?.accounts.length, qc]);
  if (
    workspace &&
    (editingSetup ||
      (location.pathname === '/' &&
        inSetup &&
        !deferred &&
        new URLSearchParams(location.search).get('tour') !== '1' &&
        isEmptyWorkspace(workspace.data)))
  ) {
    return (
      <CurrencyContext.Provider value={workspace.data.currency}>
        <WorkspaceContext.Provider value={workspace}>
          <FirstSteps
            key={String(editingSetup)}
            editing={editingSetup}
            onDefer={() => setDeferred(true)}
          />
        </WorkspaceContext.Provider>
      </CurrencyContext.Provider>
    );
  }
  return (
    <div className="app-layout">
      {drawer && (
        <button
          className="sidebar-backdrop"
          aria-label="Close navigation"
          onClick={() => setDrawer(false)}
        />
      )}
      <aside className={`sidebar ${drawer ? 'is-open' : ''}`} data-tour="navigation">
        <div className="sidebar-brand">
          <Brand />
          <button
            className="icon-btn mobile-only"
            aria-label="Close navigation"
            onClick={() => setDrawer(false)}
          >
            <X size={20} />
          </button>
        </div>
        <span className="nav-label">YOUR FINANCES</span>
        <nav aria-label="Main navigation">
          {nav.slice(0, 5).map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === '/'}
              data-tour={n.to === '/transactions' ? 'transactions' : undefined}
            >
              <n.icon size={19} strokeWidth={1.7} />
              {n.label}
            </NavLink>
          ))}
          <NavLink to="/personal-loans">
            <Landmark size={19} />
            <span>Lent & borrowed</span>
            {!!activity.data?.loans && (
              <span className="nav-count" aria-label={`${activity.data.loans} loan requests`}>
                {activity.data.loans}
              </span>
            )}
          </NavLink>
          {nav.slice(5, 6).map((n) => (
            <NavLink key={n.to} to={n.to}>
              <n.icon size={19} strokeWidth={1.7} />
              {n.label}
            </NavLink>
          ))}
          <span className="nav-label spaced">YOUR PEOPLE</span>
          <NavLink to="/connections">
            <Users size={19} />
            <span>Connections</span>
            {!!activity.data?.connections && (
              <span
                className="nav-count"
                aria-label={`${activity.data.connections} connection requests`}
              >
                {activity.data.connections}
              </span>
            )}
          </NavLink>

          <span className="nav-label spaced">A LITTLE PLANNING</span>
          {nav.slice(6, 9).map((n) => (
            <NavLink key={n.to} to={n.to}>
              <n.icon size={19} strokeWidth={1.7} />
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-note">
            <Sprout size={22} />
            <p>
              Good things take time.
              <br />
              <strong>Keep growing.</strong>
            </p>
          </div>
          {user.role === 'admin' && (
            <NavLink to="/admin/users">
              <Users size={19} />
              Admin monitor
            </NavLink>
          )}
          <span className="sidebar-private">
            <ShieldCheck size={12} />
            Your money stays yours.
          </span>
        </div>
      </aside>
      <div className="main-wrap">
        <header className="topbar">
          <div className="breadcrumb">
            <button
              className="icon-btn mobile-only"
              aria-label="Open navigation"
              onClick={() => setDrawer(true)}
            >
              <Menu size={21} />
            </button>
            <Brand compact />
            <span>Personal workspace</span>
            <span className="breadcrumb-sep">/</span>
            <strong>{name}</strong>
          </div>
          <div className="header-actions">
            {install && (
              <button
                className="icon-btn"
                aria-label={'Install ' + productName}
                onClick={async () => {
                  await (install as Event & { prompt: () => Promise<void> }).prompt();
                  setInstall(null);
                }}
              >
                <Download size={18} />
              </button>
            )}
            <button
              className="icon-btn theme-toggle"
              aria-label="Toggle dark mode"
              onClick={() =>
                setTheme(document.documentElement.classList.contains('dark') ? 'light' : 'dark')
              }
            >
              {theme === 'dark' ||
              (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches) ? (
                <Sun size={18} />
              ) : (
                <Moon size={18} />
              )}
            </button>
            <span className="header-divider" />
            <AccountMenu key={location.key} user={user} />
          </div>
        </header>
        <main className="main-content">
          <SmartSiteNotice />
          {snapshot.isPending || overview.isPending || current.isPending ? (
            <Loading />
          ) : !workspace ||
            snapshot.isError ||
            overview.isError ||
            current.isLoadingError ||
            (current.isRefetchError && !browsingMonths) ? (
            <ErrorState
              error={snapshot.error ?? overview.error ?? current.error!}
              retry={() => {
                void snapshot.refetch();
                void overview.refetch();
                void current.refetch();
              }}
            />
          ) : (
            <CurrencyContext.Provider value={workspace.data.currency}>
              <WorkspaceContext.Provider value={workspace}>
                {native && <CompanionSync />}
                <Routes>
                  <Route path="/" element={<Dashboard />} />
                  <Route path="/welcome" element={<Navigate to="/" replace />} />
                  <Route path="/transactions" element={<Transactions />} />
                  <Route path="/accounts" element={<Accounts />} />
                  <Route path="/accounts/:id" element={<AccountDetail />} />
                  <Route path="/cards" element={<CreditCards />} />
                  <Route path="/cards/:id" element={<AccountDetail cardPage />} />
                  <Route path="/loans" element={<Loans />} />
                  <Route path="/loans/:id" element={<LoanDetail />} />
                  <Route path="/connections" element={<Connections />} />
                  <Route path="/personal-loans" element={<PersonalLoans />} />
                  <Route path="/personal-loans/:mode/:id" element={<PersonalLoanDetail />} />
                  <Route path="/personal-loans/:id" element={<PersonalLoanDetail />} />
                  <Route path="/investments" element={<Investments />} />
                  <Route path="/investments/:id" element={<InvestmentDetail />} />
                  <Route path="/goals" element={<Goals />} />
                  <Route path="/budgets" element={<Budgets />} />
                  <Route path="/reports" element={<Reports />} />
                  <Route path="/profile" element={<ProfilePage />} />
                  <Route path="/settings" element={<SettingsPage />} />
                  <Route
                    path="/admin/users"
                    element={
                      user.role === 'admin' ? (
                        <AdminUsers />
                      ) : (
                        <ErrorState error={new Error('Administrator access is required.')} />
                      )
                    }
                  />
                  <Route
                    path="*"
                    element={
                      <div className="empty">
                        <h1>A little off track.</h1>
                        <Link className="btn primary" to="/">
                          Back to overview
                        </Link>
                      </div>
                    }
                  />
                </Routes>
                {quick && (
                  <TransactionDialog
                    data={snapshot.data}
                    userId={user.id}
                    guided={quick === 'guided'}
                    onClose={() => setQuick(null)}
                  />
                )}
              </WorkspaceContext.Provider>
            </CurrencyContext.Provider>
          )}
        </main>
        <footer className="page-footer">
          <span>Made for a little more peace of mind.</span>
          <span>{productName} · Personal finance</span>
        </footer>
      </div>
      <button
        type="button"
        className="btn primary floating-quick-add"
        data-tour="quick"
        aria-label="Quick add transaction"
        aria-haspopup="dialog"
        disabled={!snapshot.data || !navigator.onLine}
        onClick={() => setQuick('form')}
      >
        <Plus size={22} aria-hidden="true" />
        Quick add
      </button>
      <nav className="bottom-nav" aria-label="Mobile navigation" data-tour="navigation">
        <NavLink to="/cards">
          <CreditCard size={21} />
          <span>Credit cards</span>
        </NavLink>
        <NavLink to="/transactions" data-tour="transactions">
          <ArrowLeftRight size={21} />
          <span>Activity</span>
        </NavLink>
        <button
          className="mobile-add"
          data-tour="quick"
          aria-label="Quick add transaction"
          aria-haspopup="dialog"
          disabled={!snapshot.data || !navigator.onLine}
          onClick={() => setQuick('guided')}
        >
          <Plus size={24} />
        </button>
        <NavLink to="/accounts">
          <WalletCards size={21} />
          <span>Accounts</span>
        </NavLink>
        <button onClick={() => setDrawer(true)}>
          <Menu size={21} />
          <span>More</span>
        </button>
      </nav>
    </div>
  );
}
