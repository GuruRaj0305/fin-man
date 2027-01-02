import { useEffect, useState } from 'react';
import { openDB } from 'idb';
import {
  activityAlert,
  activityDraft,
  activityMemory,
  type ActivityInbox,
  type InboxChange,
} from '@folio/shared';
import { useWorkspace } from '../App';

// Older releases promised browser-only storage. Read just this workspace's
// record and require an explicit move before sending its extracted fields.
type Legacy = Omit<ActivityInbox, 'revision'>;
async function legacy(key: string, moved?: Legacy): Promise<Legacy | undefined> {
  if (typeof indexedDB === 'undefined') return;
  if (
    indexedDB.databases &&
    !(await indexedDB.databases()).some((db) => db.name === 'folio-activity')
  )
    return;
  const db = await openDB('folio-activity', undefined, {
    upgrade(_db, _old, _next, tx) {
      tx.abort();
    },
  });
  try {
    if (!db.objectStoreNames.contains('inboxes')) return;
    if (!moved) return await db.get('inboxes', key);
    const tx = db.transaction('inboxes', 'readwrite');
    const saved: Legacy | undefined = await tx.store.get(key);
    // Another tab running the legacy app may have edited it during the upload.
    if (JSON.stringify(saved) === JSON.stringify(moved)) {
      await tx.store.delete(key);
      await tx.done;
      return;
    }
    return saved;
  } finally {
    db.close();
  }
}

export function LegacyInbox({ move }: { move: (change: InboxChange) => Promise<ActivityInbox> }) {
  const { user, data } = useWorkspace();
  const key = JSON.stringify([user.id, user.created_at, data.currency]);
  const [local, setLocal] = useState<{ key: string; state: Legacy }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void legacy(key)
      .then((state) => {
        if (
          active &&
          state &&
          (state.drafts.length ||
            Object.keys(state.memory.accounts).length ||
            Object.keys(state.memory.merchants).length)
        )
          setLocal({ key, state });
      })
      .catch(() => {
        /* Browser storage is optional for the server inbox. */
      });
    return () => {
      active = false;
    };
  }, [key]);
  if (!local || local.key !== key) return null;
  async function migrate(state: Legacy) {
    setBusy(true);
    setError('');
    try {
      const drafts = state.drafts.map((d) =>
        activityDraft.parse({
          ...d,
          notification: d.notification && activityAlert.strip().parse(d.notification),
        }),
      );
      // Discard the legacy per-merchant account, keeping only the category.
      const memory = activityMemory.parse({
        accounts: state.memory.accounts,
        merchants: Object.fromEntries(
          Object.entries(state.memory.merchants).map(([k, v]) => [k, { category: v.category }]),
        ),
      });
      await move({ action: 'migrate', drafts, memory });
      const next = await legacy(key, state);
      setLocal(next ? { key, state: next } : undefined);
    } catch {
      setError('Could not finish moving this data. Keep this browser’s site data and try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="smart-notice smart-move">
      <span>
        Older Smart Activity data is saved only in this browser. Move pending payments and learned
        matches to your workspace before clearing site data. Your existing workspace choices take
        priority.
      </span>
      <button
        className="btn secondary"
        type="button"
        disabled={busy}
        onClick={() => void migrate(local.state)}
      >
        Move to workspace
      </button>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
