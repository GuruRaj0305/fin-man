import { Router } from 'express';
import { z } from 'zod';
import {
  currencySchema,
  emptyMemory,
  inboxInput,
  learn,
  type ActivityDraft,
  type ActivityInbox,
  type InboxChange,
} from '@folio/shared';
import { approvedDraftIds } from './activity';
import { assert, DomainError, loadData, storageId } from './data';

const changed = 'Smart Activity changed on another device. Refresh and review the latest payments.';
const workspace = z
  .object({ userId: z.coerce.number().int().positive(), currency: currencySchema })
  .strict();

async function readInbox(db: D1Database, userId: number, currency: string): Promise<ActivityInbox> {
  const [inboxes, drafts, matches] = await db.batch<Record<string, unknown>>([
    db
      .prepare(
        `SELECT i.revision FROM users u LEFT JOIN activity_inboxes i
      ON u.id=i.user_id AND u.currency=i.currency WHERE u.id=? AND u.currency=?`,
      )
      .bind(userId, currency),
    db
      .prepare(
        'SELECT draft FROM activity_drafts WHERE user_id=? AND currency=? ORDER BY position DESC',
      )
      .bind(userId, currency),
    db
      .prepare('SELECT match_key,target_id FROM activity_matches WHERE user_id=? AND currency=?')
      .bind(userId, currency),
  ]);
  const inbox = inboxes.results[0];
  if (!inbox) throw new DomainError('Workspace currency changed. Reload Folio.', 409);
  const memory = emptyMemory();
  for (const row of matches.results) {
    const key = String(row.match_key),
      target = String(row.target_id);
    if (key.includes('/')) memory.merchants[key] = { category: target };
    else memory.accounts[key] = target;
  }
  return {
    revision: Number(inbox.revision ?? 0),
    drafts: drafts.results.map((row) => JSON.parse(String(row.draft)) as ActivityDraft),
    memory,
  };
}

type Approval = Pick<ActivityDraft, 'id' | 'kind' | 'account'> & { category?: string | null };
type Change = InboxChange | { action: 'approve'; items: Approval[] };

// Only update rows affected by the command. In particular, an approval must
// learn from the verified ledger choice and the original extracted ending.
async function inboxWrites(
  db: D1Database,
  userId: number,
  currency: string,
  revision: number,
  change: Change,
) {
  const current = await readInbox(db, userId, currency);
  if (current.revision !== revision) throw new DomainError(changed, 409);
  const pending = new Map(current.drafts.map((d) => [d.id, d]));
  const writes: D1PreparedStatement[] = [];
  let remove: string[] = [];
  let memory = emptyMemory();
  let collection: string | undefined;
  if (change.action === 'approve') {
    for (const item of change.items) {
      const draft = pending.get(item.id);
      if (!draft) throw new DomainError(changed, 409);
      learn(memory, { ...draft, ...item, category: item.category ?? '' });
      if (item.kind === 'collection') collection = storageId(userId, 'smart_' + item.id);
      remove.push(item.id);
    }
  } else if (change.action === 'remove') {
    remove = change.ids;
  } else if (change.action === 'edit') {
    if (!pending.has(change.draft.id)) throw new DomainError(changed, 409);
    writes.push(
      db
        .prepare('UPDATE activity_drafts SET draft=? WHERE user_id=? AND currency=? AND id=?')
        .bind(JSON.stringify(change.draft), userId, currency, change.draft.id),
    );
  } else {
    if (change.action === 'migrate') memory = change.memory;
    const approved =
      change.action === 'migrate' ? approvedDraftIds(await loadData(db, userId)) : undefined;
    const added = change.drafts.filter(
      (d) => !pending.has(d.id) && !approved?.has('smart_' + d.id),
    );
    assert(
      pending.size + added.length <= 1000,
      'Review or ignore pending payments first. This workspace holds up to 1,000 drafts.',
    );
    // Bound each JSON parameter even for long notes and lists of amount choices.
    for (let i = 0; i < added.length; i += 50) {
      writes.push(
        db
          .prepare(
            `INSERT INTO activity_drafts(user_id,currency,id,position,draft)
        SELECT ?,?,json_extract(value,'$.id'),? - key,value FROM json_each(?)`,
          )
          .bind(
            userId,
            currency,
            (revision + 1) * 1000 - i,
            JSON.stringify(added.slice(i, i + 50)),
          ),
      );
    }
  }
  if (remove.length)
    writes.push(
      db
        .prepare(
          `DELETE FROM activity_drafts WHERE user_id=? AND currency=?
    AND id IN (SELECT value FROM json_each(?))`,
        )
        .bind(userId, currency, JSON.stringify(remove)),
    );
  const matches = [
    ...Object.entries(memory.accounts),
    ...Object.entries(memory.merchants).map(([key, { category }]) => [key, category]),
  ];
  for (let i = 0; i < matches.length; i += 1000) {
    const conflict =
      change.action === 'migrate' ? 'NOTHING' : 'UPDATE SET target_id=excluded.target_id';
    writes.push(
      db
        .prepare(
          `INSERT INTO activity_matches(user_id,currency,match_key,target_id)
      SELECT ?,?,json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?) WHERE true
      ON CONFLICT(user_id,currency,match_key) DO ${conflict}`,
        )
        .bind(userId, currency, JSON.stringify(matches.slice(i, i + 1000))),
    );
  }
  // A collection uses a conditional INSERT. If it wrote nothing, fail the
  // revision guard too so we never consume a draft without a recorded payment.
  // Migration 0017 requires the legacy learning column. Keep it enabled for
  // older readers, regardless of the previous workspace preference.
  writes.unshift(
    db
      .prepare(
        `INSERT INTO activity_inboxes(user_id,currency,revision,learning)
    VALUES(?,?,CASE WHEN ? IS NULL OR EXISTS(SELECT 1 FROM loan_collections WHERE id=? AND user_id=?)
      THEN ? ELSE -1 END,1)
    ON CONFLICT(user_id,currency) DO UPDATE SET revision=excluded.revision,learning=1`,
      )
      .bind(userId, currency, collection ?? null, collection ?? null, userId, revision + 1),
  );
  return writes;
}

// Direct Android rules and older clients approve without a server inbox.
export function approvalWrites(
  db: D1Database,
  userId: number,
  currency: string,
  revision: number | undefined,
  items: Approval[],
) {
  return revision === undefined
    ? []
    : inboxWrites(db, userId, currency, revision, { action: 'approve', items });
}

export function createInboxRoutes(db: D1Database) {
  const router = Router();
  router.get('/activity/inbox', async (req, res) => {
    const { userId, currency } = workspace.parse(req.query);
    assert(userId === res.locals.user.id, 'Workspace changed. Reload Folio.');
    return res.json(await readInbox(db, userId, currency));
  });
  router.put('/activity/inbox', async (req, res) => {
    const { userId, currency, revision, change } = inboxInput.parse(req.body);
    assert(userId === res.locals.user.id, 'Workspace changed. Reload Folio.');
    await db.batch(await inboxWrites(db, userId, currency, revision, change));
    return res.json(await readInbox(db, userId, currency));
  });
  return router;
}
