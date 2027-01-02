import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, ChevronRight, CirclePlay, Compass } from 'lucide-react';
import { useWorkspace } from '../App';
import {
  AccountDialog,
  BudgetDialog,
  GoalDialog,
  HoldingDialog,
  TransactionDialog,
} from '../components/forms';
import { ProfileLines } from '../components/ProfileLines';
import { Progress } from '../components/ui';
import { useOnboarding } from './preferences';
import { checklist, isEmptyWorkspace, type Entry } from './checklist';

export function Guide({ open }: { open: (entry: Entry) => void }) {
  const { user, data } = useWorkspace();
  const preferences = user.onboarding;
  const save = useOnboarding();
  const tasks =
    preferences && preferences.stage !== 'dismissed' ? checklist(data, preferences.interests) : [];
  const next = tasks.find((task) => !task.done);
  // A one-step setup can finish before the first visit to Overview. Offer the
  // tour on that visit or when the last task is saved here, never on every login.
  const [showFinish, setShowFinish] = useState(() => preferences?.stage === 'account' || !!next);
  if (!preferences) {
    if (!isEmptyWorkspace(data)) return null;
    return (
      <section className="guide-invite panel" aria-label="Getting started">
        <div>
          <h2>Welcome to Folio</h2>
          <p>Choose what you want to track and we’ll guide you through your first steps.</p>
        </div>
        <button
          className="btn primary"
          disabled={!navigator.onLine || save.isPending}
          onClick={() => save.mutate({ stage: 'interests', interests: [] })}
        >
          Start setup <ArrowRight size={17} />
        </button>
        <Link to="/?tour=1" className="guide-tour">
          <CirclePlay size={18} /> Take a quick tour
        </Link>
        <button
          className="text-btn"
          disabled={!navigator.onLine || save.isPending}
          onClick={() => save.mutate({ stage: 'dismissed', interests: [] })}
        >
          Dismiss
        </button>
        {save.error && (
          <p className="form-error" role="alert">
            {save.error.message}
          </p>
        )}
      </section>
    );
  }
  if (preferences.stage === 'dismissed') return null;
  if (!next) {
    if (!showFinish) return null;
    return (
      <section className="guide-invite panel" aria-label="Setup complete">
        <div role="status">
          <h2>You’re all set</h2>
          <p>You’ve completed your checklist. You can edit your interests anytime in Settings.</p>
        </div>
        <Link to="/?tour=1" className="guide-tour" onClick={() => setShowFinish(false)}>
          <CirclePlay size={18} /> Take a quick tour
        </Link>
        <button type="button" className="text-btn" onClick={() => setShowFinish(false)}>
          Dismiss
        </button>
      </section>
    );
  }
  const done = tasks.filter((task) => task.done).length;
  const percent = Math.round((done / tasks.length) * 100);
  const action = (
    <>
      {next.action}
      <ArrowRight size={17} />
    </>
  );
  return (
    <section className="getting-started" aria-label="Getting started">
      <div className="guide-intro">
        <ProfileLines />
        <div className="guide-meta">
          <span>Getting started</span>
          <span aria-live="polite">
            {done} of {tasks.length} · {percent}%
          </span>
        </div>
        <Progress label="Setup progress" value={percent} />
        <h2>
          Let’s get you started, <bdi>{user.name}</bdi>.
        </h2>
        <p>{next.hint}</p>
        <div className="guide-actions">
          {next.entry ? (
            <button className="btn" disabled={!navigator.onLine} onClick={() => open(next.entry!)}>
              {action}
            </button>
          ) : (
            <Link className="btn" to={next.to}>
              {action}
            </Link>
          )}
          <Link to="/?tour=1" className="guide-tour">
            <CirclePlay size={18} />
            Take a quick tour
          </Link>
        </div>
      </div>
      <div className="guide-list">
        <div className="guide-tools">
          <h3>Your checklist</h3>
          <Link to="/get-started" state={{ from: 'overview' }} className="text-btn">
            Edit interests
          </Link>
          <button
            className="text-btn"
            disabled={!navigator.onLine || save.isPending}
            onClick={() => save.mutate({ ...preferences, stage: 'dismissed' })}
          >
            Dismiss
          </button>
        </div>
        {save.error && (
          <p className="form-error" role="alert">
            {save.error.message}
          </p>
        )}
        <ol>
          {tasks.map((task) => {
            const contents = (
              <>
                <span className="task-circle">
                  {task.done && <Check size={14} strokeWidth={3} />}
                </span>
                <span>
                  <span className="sr-only">{task.done ? 'Completed, ' : ''}</span>
                  {task.label}
                </span>
                <ChevronRight size={16} />
              </>
            );
            return (
              <li
                key={task.label}
                className={task.done ? 'complete' : task === next ? 'next' : undefined}
              >
                {task.done || !task.entry ? (
                  <Link to={task.done ? task.to.split('?')[0] : task.to}>{contents}</Link>
                ) : (
                  <button disabled={!navigator.onLine} onClick={() => open(task.entry!)}>
                    {contents}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

export function DashboardEntry({ entry, close }: { entry: Entry; close: () => void }) {
  const { data, month, user } = useWorkspace();
  switch (entry) {
    case 'account':
      return <AccountDialog onClose={close} />;
    case 'card':
      return <AccountDialog card onClose={close} />;
    case 'loan':
      return <AccountDialog loan onClose={close} />;
    case 'investment':
      return <HoldingDialog onClose={close} />;
    case 'goal':
      return <GoalDialog data={data} onClose={close} />;
    case 'budget':
      return <BudgetDialog data={data} month={month} onClose={close} />;
    default:
      return (
        <TransactionDialog
          userId={user.id}
          data={data}
          defaultType={entry === 'income' ? 'income' : 'expense'}
          onClose={close}
        />
      );
  }
}

export function GuideSettings() {
  const { user, data } = useWorkspace();
  const preferences = user.onboarding;
  const save = useOnboarding();
  const hidden = !preferences || preferences.stage === 'dismissed';
  const complete = !checklist(data, preferences?.interests ?? []).some((task) => !task.done);
  return (
    <section className="panel guide-settings">
      <h2>
        <Compass size={20} />
        Getting started
      </h2>
      <p>Explore Folio or choose what to include in your dashboard checklist.</p>
      <div className="settings-buttons">
        <Link className="btn secondary" to="/?tour=1">
          <CirclePlay size={17} />
          Take a quick tour
        </Link>
        <Link className="btn secondary" to="/get-started">
          Edit interests
        </Link>
        {!complete && (
          <button
            className="text-btn"
            disabled={!navigator.onLine || save.isPending}
            onClick={() =>
              save.mutate({
                stage: hidden ? 'guide' : 'dismissed',
                interests: preferences?.interests ?? [],
              })
            }
          >
            {hidden ? 'Show checklist' : 'Hide checklist'}
          </button>
        )}
      </div>
      {complete && <p>You’ve completed every step in your checklist.</p>}
      {save.isSuccess && (
        <p role="status">
          {hidden ? (
            'Checklist hidden.'
          ) : (
            <>
              Checklist restored.{' '}
              <Link to="/" className="text-link">
                View dashboard
              </Link>
            </>
          )}
        </p>
      )}
      {save.error && (
        <p className="form-error" role="alert">
          {save.error.message}
        </p>
      )}
    </section>
  );
}
