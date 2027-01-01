import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowUpRight,
  Check,
  Clock3,
  History,
  Inbox,
  Loader2,
  MoreHorizontal,
  Search,
  Send,
  ShieldCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  personSearch,
  PERSON_SEARCH_MOBILE_ERROR,
  type Connection,
  type Person,
} from '@folio/shared';
import { useWorkspace } from '../App';
import { api, useSave } from '../lib';
import { ErrorState, PageHeading } from '../components/ui';
import { SocialAction } from '../components/PersonalLoanForms';

type ConnectionView = 'connected' | 'received' | 'sent' | 'history';
const views = [
  {
    key: 'connected',
    label: 'Connected',
    title: 'Your connections',
    description: 'People you can share lending and borrowing records with.',
  },
  {
    key: 'received',
    label: 'Received',
    title: 'Requests for you',
    description: 'Choose who you want to connect with.',
  },
  {
    key: 'sent',
    label: 'Sent',
    title: 'Sent requests',
    description: 'Your friend needs to accept before you can share a loan.',
  },
  {
    key: 'history',
    label: 'History',
    title: 'Connection history',
    description: 'Past requests, removed connections and blocked people.',
  },
] as const;

function PersonIdentity({ person }: { person: Person }) {
  const initials = person.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join('')
    .toUpperCase();
  return (
    <div className="connection-person">
      <span className="connection-avatar" aria-hidden="true">
        {initials}
      </span>
      <div>
        <h3>{person.name}</h3>
        <span className="user-mobile">{person.mobile}</span>
      </div>
    </div>
  );
}

function ConnectionOptions({ connection }: { connection: Connection }) {
  const [open, setOpen] = useState(false),
    container = useRef<HTMLDivElement>(null),
    button = useRef<HTMLButtonElement>(null),
    id = useId();
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !container.current?.contains(event.target))
        setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !(event.target instanceof Element && event.target.closest('dialog'))
      ) {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return (
    <div
      className="connection-options"
      ref={container}
      onBlur={(event) => {
        if (
          event.relatedTarget instanceof Node &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          setOpen(false);
      }}
    >
      <button
        type="button"
        className="icon-btn"
        ref={button}
        aria-label={`More options for ${connection.person.name}`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <MoreHorizontal size={19} />
      </button>
      {open && (
        <div
          id={id}
          className="connection-options-panel"
          role="group"
          aria-label={`Manage ${connection.person.name}`}
        >
          <span>Manage connection</span>
          {connection.status === 'accepted' && (
            <SocialAction
              appearance="text"
              path={`/connections/${connection.id}/remove`}
              danger
              confirmation="Remove this connection? Pending loan requests will be cancelled. Confirmed loans and repayments remain available until settled."
            >
              Remove connection
            </SocialAction>
          )}
          <SocialAction
            appearance="text"
            path={`/connections/${connection.id}/block`}
            danger
            confirmation="Block new connection and loan requests from this person? Pending loan requests will be cancelled. Existing loans remain available for repayment and correction."
          >
            Block
          </SocialAction>
        </div>
      )}
    </div>
  );
}

function ConnectButton({ person, onRequested }: { person: Person; onRequested: () => void }) {
  const save = useSave();
  return (
    <div className="connection-request-action">
      <button
        className="btn primary"
        disabled={save.isPending || !navigator.onLine}
        onClick={async () => {
          try {
            await save.mutateAsync({ path: '/connections', body: { user_id: person.id } });
            // Refreshing connections replaces this button before mutation callbacks can run.
            onRequested();
          } catch {
            // The mutation error is displayed below.
          }
        }}
      >
        {save.isPending ? <Loader2 size={16} className="spin" /> : <UserPlus size={16} />}
        {save.isPending ? 'Sending…' : 'Send connection request'}
      </button>
      {save.error && (
        <p className="form-error" role="alert">
          {save.error.message}
        </p>
      )}
    </div>
  );
}

export function Connections() {
  const { user } = useWorkspace(),
    [mobile, setMobile] = useState(''),
    [attempted, setAttempted] = useState(false),
    [submitted, setSubmitted] = useState(''),
    [filter, setFilter] = useState(''),
    [view, setView] = useState<ConnectionView | null>(null);
  const mobileInput = useRef<HTMLInputElement>(null),
    discovery = useRef<HTMLElement>(null),
    list = useRef<HTMLElement>(null),
    mobileErrorId = useId(),
    mobileHintId = useId(),
    tabsId = useId(),
    panelId = useId(),
    parsedMobile = personSearch.safeParse({ mobile }),
    mobileError = attempted && !parsedMobile.success ? PERSON_SEARCH_MOBILE_ERROR : '';
  const connections = useQuery({
    queryKey: ['connections', user.id],
    queryFn: ({ signal }) => api<{ data: Connection[] }>('/connections', 'GET', undefined, signal),
  });
  const search = useQuery({
    queryKey: ['person-search', user.id, submitted],
    queryFn: ({ signal }) =>
      api<{ data: Person[] }>('/people/search', 'POST', { mobile: submitted }, signal),
    enabled: !!submitted,
    retry: false,
  });
  const rows = connections.data?.data ?? [],
    groups: Record<ConnectionView, Connection[]> = {
      connected: rows.filter((c) => c.status === 'accepted'),
      received: rows.filter((c) => c.status === 'pending' && c.recipient_id === user.id),
      sent: rows.filter((c) => c.status === 'pending' && c.requester_id === user.id),
      history: rows.filter((c) => !['accepted', 'pending'].includes(c.status)),
    };
  const active = view ?? (groups.received.length ? 'received' : 'connected'),
    selected = views.find((tab) => tab.key === active)!,
    matching = groups[active].filter((c) =>
      `${c.person.name} ${c.person.mobile}`.toLowerCase().includes(filter.trim().toLowerCase()),
    );
  useEffect(() => {
    // Prioritize requests on arrival, then keep background updates from changing the view.
    if (connections.data && view === null)
      setView(
        connections.data.data.some((c) => c.status === 'pending' && c.recipient_id === user.id)
          ? 'received'
          : 'connected',
      );
  }, [connections.data, user.id, view]);
  function selectView(next: ConnectionView) {
    setView(next);
    setFilter('');
  }
  function findFriend() {
    discovery.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    mobileInput.current?.focus({ preventScroll: true });
  }
  function review(next: ConnectionView) {
    selectView(next);
    list.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function status(c: Connection) {
    return c.status === 'accepted'
      ? 'Connected'
      : c.status === 'pending'
        ? c.recipient_id === user.id
          ? 'Wants to connect'
          : 'Awaiting approval'
        : c.status === 'rejected'
          ? c.recipient_id === user.id
            ? 'You declined'
            : 'Request declined'
          : c.status === 'removed'
            ? 'Disconnected'
            : c.status === 'blocked'
              ? 'Blocked'
              : 'Request cancelled';
  }
  function connectionRow(c: Connection) {
    const incoming = c.recipient_id === user.id,
      path = `/connections/${c.id}`;
    return (
      <article
        className="connection-row"
        key={c.id}
        aria-label={`Connection with ${c.person.name}`}
      >
        <div className="connection-row-person">
          <PersonIdentity person={c.person} />
          <span className={`connection-status ${c.status === 'accepted' ? 'is-connected' : ''}`}>
            {c.status === 'accepted' ? (
              <Check size={12} />
            ) : c.status === 'pending' ? (
              <Clock3 size={12} />
            ) : null}
            {status(c)}
          </span>
        </div>
        <div className="connection-row-actions">
          {c.status === 'accepted' && (
            <Link className="btn secondary" to={`/personal-loans?connection=${c.id}`}>
              Request loan <ArrowUpRight size={15} />
            </Link>
          )}
          {c.status === 'pending' && incoming && (
            <>
              <SocialAction
                path={`${path}/accept`}
                appearance="primary"
                onDone={() => {
                  if (groups.received.length === 1) selectView('connected');
                }}
              >
                Accept connection
              </SocialAction>
              <SocialAction
                path={`${path}/reject`}
                appearance="text"
                danger
                confirmation="Decline this connection request? They cannot send another request unless you initiate a connection."
              >
                Reject connection
              </SocialAction>
            </>
          )}
          {c.status === 'pending' && !incoming && (
            <SocialAction
              path={`${path}/cancel`}
              appearance="text"
              confirmation="Cancel your pending connection request?"
            >
              Cancel request
            </SocialAction>
          )}
          {['rejected', 'cancelled', 'removed'].includes(c.status) && c.can_request && (
            <ConnectButton person={c.person} onRequested={() => selectView('sent')} />
          )}
          {c.status === 'blocked' ? (
            <SocialAction
              path={`${path}/unblock`}
              confirmation="Unblock this person? Connecting again will still require a new request and approval."
            >
              Unblock
            </SocialAction>
          ) : (
            <ConnectionOptions connection={c} />
          )}
        </div>
      </article>
    );
  }
  const emptyCopy = filter.trim()
    ? {
        title: 'No matching people',
        description: 'Try a different name or mobile number.',
        icon: Search,
      }
    : active === 'connected'
      ? {
          title: 'Your circle starts here',
          description:
            'Find a friend and send a request. Once they accept, you can share a personal loan.',
          icon: Users,
        }
      : active === 'received'
        ? {
            title: 'You’re all caught up',
            description: 'New connection requests will appear here for you to review.',
            icon: Inbox,
          }
        : active === 'sent'
          ? {
              title: 'No requests waiting',
              description: 'Requests you send stay here until your friend responds.',
              icon: Send,
            }
          : {
              title: 'No past connections',
              description: 'Past requests and blocked people will appear here.',
              icon: History,
            };
  const EmptyIcon = emptyCopy.icon;
  return (
    <div className="connections-page">
      <PageHeading
        eyebrow="YOUR PEOPLE"
        title="Connections"
        description="A little trust. A clearer way to lend and borrow together."
        action={
          <div className="heading-actions">
            <Link className="btn secondary connection-loans-link" to="/personal-loans">
              Lent & borrowed <ArrowUpRight size={15} />
            </Link>
            <button className="btn primary" onClick={findFriend}>
              <UserPlus size={16} />
              Find a friend
            </button>
          </div>
        }
      />
      <div className={`connections-layout ${rows.length ? 'has-people' : ''}`}>
        <section className="panel connections-list" ref={list} aria-label="Manage connections">
          <div className="connections-list-heading">
            <span className="connections-section-icon" aria-hidden="true">
              <Users size={20} />
            </span>
            <div>
              <h2>Your circle</h2>
              <p>Connections and requests, all in one place.</p>
            </div>
          </div>
          <div
            className="connection-tabs"
            role="tablist"
            aria-label="Connection views"
            onKeyDown={(event) => {
              const current = views.findIndex((tab) => tab.key === active),
                next =
                  event.key === 'ArrowRight'
                    ? (current + 1) % views.length
                    : event.key === 'ArrowLeft'
                      ? (current + views.length - 1) % views.length
                      : event.key === 'Home'
                        ? 0
                        : event.key === 'End'
                          ? views.length - 1
                          : -1;
              if (next < 0) return;
              event.preventDefault();
              selectView(views[next].key);
              const tabs = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]');
              tabs[next]?.focus();
            }}
          >
            {views.map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                id={`${tabsId}-${tab.key}`}
                aria-controls={panelId}
                aria-selected={active === tab.key}
                tabIndex={active === tab.key ? 0 : -1}
                onClick={() => selectView(tab.key)}
              >
                {tab.label}
                <span
                  className={tab.key === 'received' && groups.received.length ? 'has-requests' : ''}
                >
                  {connections.data ? groups[tab.key].length : '—'}
                </span>
              </button>
            ))}
          </div>
          <div
            role="tabpanel"
            id={panelId}
            aria-labelledby={`${tabsId}-${active}`}
            tabIndex={0}
            className="connection-tab-panel"
          >
            <div className="connection-view-heading">
              <div>
                <h2>{selected.title}</h2>
                <p>{selected.description}</p>
              </div>
              {!!groups[active].length && (
                <span className="connection-view-count">
                  {groups[active].length} {groups[active].length === 1 ? 'person' : 'people'}
                </span>
              )}
            </div>
            {(!!groups[active].length || !!filter) && (
              <label className="connection-list-search">
                <Search size={16} />
                <input
                  type="search"
                  aria-label="Search connections"
                  placeholder="Search by name or mobile number"
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                  maxLength={24}
                />
                {filter && (
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="Clear connection search"
                    onClick={() => setFilter('')}
                  >
                    <X size={14} />
                  </button>
                )}
              </label>
            )}
            {connections.isPending ? (
              <div className="connections-loading" role="status">
                <Loader2 size={22} className="spin" />
                Loading your connections…
              </div>
            ) : connections.isError ? (
              <ErrorState error={connections.error} retry={() => void connections.refetch()} />
            ) : matching.length ? (
              <div className="connection-rows">{matching.map(connectionRow)}</div>
            ) : (
              <div className="connections-empty">
                <span className="connections-empty-icon">
                  <EmptyIcon size={27} strokeWidth={1.5} />
                </span>
                <h3>{emptyCopy.title}</h3>
                <p>{emptyCopy.description}</p>
                {filter.trim() ? (
                  <button className="text-link" onClick={() => setFilter('')}>
                    Clear search
                  </button>
                ) : (
                  active === 'connected' && (
                    <button className="text-link" onClick={findFriend}>
                      Find a friend <ArrowUpRight size={14} />
                    </button>
                  )
                )}
              </div>
            )}
          </div>
          <div className="connections-list-footer">
            <ShieldCheck size={14} />
            <span>Connecting never shares your account balances.</span>
          </div>
        </section>
        <aside className="connections-discovery">
          <section
            className="panel connection-find"
            ref={discovery}
            aria-labelledby="find-person-title"
          >
            <div className="connection-find-heading">
              <span className="connections-section-icon" aria-hidden="true">
                <UserPlus size={20} />
              </span>
              <div>
                <h2 id="find-person-title">Find someone on Folio</h2>
                <p>Start with a connection request.</p>
              </div>
            </div>
            <form
              className="people-search"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                setAttempted(true);
                if (!parsedMobile.success) {
                  setSubmitted('');
                  mobileInput.current?.focus();
                  return;
                }
                setSubmitted(parsedMobile.data.mobile);
                if (parsedMobile.data.mobile === submitted) void search.refetch();
              }}
            >
              <div className="people-search-field">
                <label htmlFor={`${mobileHintId}-input`}>Friend’s mobile number</label>
                <div className={`connection-mobile-input ${mobileError ? 'is-invalid' : ''}`}>
                  <Search size={16} />
                  <input
                    ref={mobileInput}
                    id={`${mobileHintId}-input`}
                    type="tel"
                    autoComplete="off"
                    required
                    maxLength={24}
                    value={mobile}
                    aria-invalid={mobileError ? true : undefined}
                    aria-describedby={mobileError ? mobileErrorId : mobileHintId}
                    onChange={(event) => {
                      setMobile(event.target.value);
                      setSubmitted('');
                    }}
                    placeholder="10-digit mobile number"
                  />
                </div>
                {mobileError ? (
                  <p className="form-error" role="alert" id={mobileErrorId}>
                    {mobileError}
                  </p>
                ) : (
                  <small id={mobileHintId}>Use their full registered mobile number.</small>
                )}
              </div>
              <button className="btn primary" disabled={search.isFetching || !navigator.onLine}>
                {search.isFetching ? <Loader2 size={16} className="spin" /> : <Search size={16} />}
                Find person
              </button>
            </form>
            {!!submitted && (
              <div className="connection-search-results" aria-live="polite">
                {search.isPending ? (
                  <p className="connection-search-status" role="status">
                    <Loader2 size={16} className="spin" />
                    Finding your friend…
                  </p>
                ) : search.isError ? (
                  <p className="form-error" role="alert">
                    {search.error.message}
                  </p>
                ) : search.data?.data.length ? (
                  search.data.data.map((person) => {
                    const existing = rows.find((c) => c.person.id === person.id);
                    return (
                      <article
                        className="connection-search-person"
                        key={person.id}
                        aria-label={`Search result for ${person.name}`}
                      >
                        <span className="connection-found">
                          <Check size={13} />
                          Member found
                        </span>
                        <PersonIdentity person={person} />
                        {!existing ||
                        (existing.can_request &&
                          !['accepted', 'pending'].includes(existing.status)) ? (
                          <ConnectButton person={person} onRequested={() => selectView('sent')} />
                        ) : existing.status === 'accepted' ? (
                          <>
                            <span className="connection-result-note">
                              You’re already connected.
                            </span>
                            <button className="btn secondary" onClick={() => review('connected')}>
                              View connection <ArrowUpRight size={14} />
                            </button>
                          </>
                        ) : existing.status === 'pending' ? (
                          <>
                            <span className="connection-result-note">
                              {existing.recipient_id === user.id
                                ? 'This person has sent you a request.'
                                : 'Your request has been sent.'}
                            </span>
                            <button
                              className="btn secondary"
                              onClick={() =>
                                review(existing.recipient_id === user.id ? 'received' : 'sent')
                              }
                            >
                              {existing.recipient_id === user.id
                                ? 'Review request'
                                : 'View sent request'}
                              <ArrowUpRight size={14} />
                            </button>
                          </>
                        ) : (
                          <>
                            <p className="connection-result-note">
                              {existing.status === 'blocked'
                                ? 'You’ve blocked this person. Unblock them in History to connect again.'
                                : 'This request was declined. Your friend must start a new connection.'}
                            </p>
                            <button className="btn secondary" onClick={() => review('history')}>
                              View history <ArrowUpRight size={14} />
                            </button>
                          </>
                        )}
                      </article>
                    );
                  })
                ) : (
                  <div className="connection-search-empty">
                    <Users size={22} />
                    <strong>No matching member</strong>
                    <p>
                      Check the mobile number. Your friend needs a Folio account for a shared
                      record, or you can manage a loan privately.
                    </p>
                    <Link className="text-link" to="/personal-loans?new=private">
                      Record a private loan <ArrowUpRight size={14} />
                    </Link>
                  </div>
                )}
              </div>
            )}
            <div className="connection-approval-note">
              <ShieldCheck size={15} />
              <p>Your friend chooses whether to accept. Your finances stay private.</p>
            </div>
          </section>
          <div className="connection-guide">
            <h2>Share a loan in three steps.</h2>
            <ol>
              <li>
                <span>1</span>
                <div>
                  <strong>Find your friend</strong>
                  <p>Send a request to their registered mobile number.</p>
                </div>
              </li>
              <li>
                <span>2</span>
                <div>
                  <strong>Connect by mutual approval</strong>
                  <p>They accept when they’re ready.</p>
                </div>
              </li>
              <li>
                <span>3</span>
                <div>
                  <strong>Keep loans clear, together</strong>
                  <p>Agree on each loan and repayment.</p>
                </div>
              </li>
            </ol>
          </div>
        </aside>
      </div>
    </div>
  );
}
