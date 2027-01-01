/**
 * v0.16.0 linked transfers between a person's own accounts and a joint account.
 * Design: Project doc claude/v0.16.0-design.md.
 *
 * The two halves live in DIFFERENT files: one in that person's personal.json,
 * one in the shared joint.json. A device only ever writes its own person's
 * file and the joint one, so a change for the other person travels through
 * joint.json and their device applies it at its next sync (settleLinks).
 *
 * WHAT IS STORED
 *  - Both halves are plain entries (`transferId: null`, which a merge would
 *    otherwise clear) carrying `link`:
 *      personal half: { id, ledger: 'joint', accountId: <joint account>, rev }
 *      joint half:    { id, ledger: 'personal', accountId: <their account>, person, rev }
 *    `rev` counts changes made to the pair. A joint half with the higher rev was
 *    corrected on the joint side, and is carried to the personal half; equal
 *    revs with different figures (an older version edited one side) are shown
 *    as a mismatch and never fixed silently.
 *      textRev (joint) - the rev at which its description last changed
 *      note (personal) - why this device changed or added it; display only
 *      solo (joint)    - its owner deleted their half on purpose: don't add it again
 *  - A recurring transfer to/from a joint account lives in joint.json as plain
 *    money in/out of the joint account, with
 *      link: { ledger: 'personal', accountId, person, since, envelopeSplits? }
 *  - `person` is a neutral id, kept in personal.json (a 'jointPerson' record) so
 *    that person's devices share it. Names are on the joint account (`people`).
 *
 * WHAT IS ONLY FOR DISPLAY (joint.js adds it on combining, and strips it on
 * splitting): a matching pair shares `transferId: 'xlnk:<link id>'`, and this
 * person's own recurring items read as ordinary transfers.
 *
 * Nothing here assumes there is only one joint account. Pure functions, no I/O.
 */
import { updateTransaction, deleteTransaction } from './ops.js';
import { fitSplits } from './envelopes.js';
import { fitExpense } from './expenses.js';
import { projections } from './schedule.js';

export const XLINK = 'xlnk:';
export const PERSON_RECORD = 'jointPerson';
const PERSON_ID = 'joint-person';
export const LINK_LEEWAY_PENCE = 500;
export const LINK_LEEWAY_DAYS = 7;

const touch = (ledger) => ({ ...ledger, lastModified: new Date().toISOString() });
const opposite = (d) => (d === 'credit' ? 'debit' : 'credit');
const rev = (t) => t?.link?.rev ?? 0;
const sameMoney = (a, b) => a.amount === b.amount && a.date === b.date && a.direction === b.direction;
/** Halves agree on the money and the day. Their wording may differ. */
export const inStep = (p, j) => p.amount === j.amount && p.date === j.date && p.direction === opposite(j.direction);
export const isPersonalHalf = (t) => t?.link?.ledger === 'joint' && Boolean(t.link.id);
export const isJointHalf = (t) => t?.link?.ledger === 'personal' && Boolean(t.link.id);
export const isCrossTransfer = (t) => Boolean(t?.transferId?.startsWith(XLINK));

/**
 * The other half's record id. Worked out, never random, so two devices doing
 * the same thing end up with one record. Applying it twice gives the first id.
 */
export const otherHalfId = (id) => (id.startsWith('lnk:') ? id.slice(4) : `lnk:${id}`);

// ------------------------------------------------------------------ people

/**
 * This person's neutral id. Until it's stored it is worked out from their
 * oldest account, so two of their devices always arrive at the same one.
 */
export function personIdOf(personal) {
  const rec = personal?.scheduledItems.find((r) => r.recordType === PERSON_RECORD);
  if (rec) return rec.personId;
  const oldest = [...(personal?.accounts ?? [])].sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.id.localeCompare(b.id))[0];
  return oldest ? `p-${oldest.id}` : null;
}

function withPerson(ledger, person) {
  if (ledger.scheduledItems.some((r) => r.recordType === PERSON_RECORD)) return ledger;
  return { ...ledger, scheduledItems: [...ledger.scheduledItems, { id: PERSON_ID, recordType: PERSON_RECORD, personId: person }] };
}

/** Everyone's name, from every joint account: { [person]: name }. */
export const peopleNames = (joint) => Object.assign({}, ...(joint?.accounts ?? []).map((a) => a.people ?? {}));

/** Set this person's name as the other person sees it. Works on the combined ledger. */
export function setPersonName(ledger, { jointIds, person }, name) {
  const clean = (name ?? '').trim();
  if (!clean) throw new Error('Enter a name');
  return touch(withPerson({
    ...ledger,
    accounts: ledger.accounts.map((a) => (jointIds.has(a.id) ? { ...a, people: { ...a.people, [person]: clean } } : a)),
  }, person));
}

// ------------------------------------------------------------------ recurring items: stored <-> shown

/** Stored joint item -> the transfer its own person sees. Anyone else keeps the plain money in/out. */
export function showItem(item, person, personalIds) {
  const l = item.link;
  if (item.recordType !== 'recurring' || l?.ledger !== 'personal' || l.person !== person || !personalIds.has(l.accountId)) return item;
  const [from, to] = item.kind === 'in' ? [l.accountId, item.accountId] : [item.accountId, l.accountId];
  return { ...item, kind: 'transfer', accountId: from, toAccountId: to, envelopeSplits: l.envelopeSplits ?? null };
}

/** And back. An item no longer crossing the two files just loses its link. */
export function storeItem(item, jointIds) {
  if (item.recordType !== 'recurring' || item.kind !== 'transfer' || !item.link) return item;
  const fromJoint = jointIds.has(item.accountId);
  if (fromJoint === jointIds.has(item.toAccountId)) {
    const { link, ...rest } = item; // eslint-disable-line no-unused-vars
    return rest;
  }
  const { envelopeSplits: _old, ...link } = item.link; // eslint-disable-line no-unused-vars
  return {
    ...item,
    kind: fromJoint ? 'out' : 'in',
    accountId: fromJoint ? item.accountId : item.toAccountId,
    toAccountId: null,
    envelopeSplits: null,
    link: { ...link, accountId: fromJoint ? item.toAccountId : item.accountId, ...(item.envelopeSplits ? { envelopeSplits: item.envelopeSplits } : {}) },
  };
}

// ------------------------------------------------------------------ making links

function halves(p, j, { id, person, r = 1 }) {
  return {
    p: { ...p, transferId: XLINK + id, category: null, link: { id, ledger: 'joint', accountId: j.accountId, rev: r } },
    j: { ...j, transferId: XLINK + id, category: null, link: { id, ledger: 'personal', accountId: p.accountId, person, rev: r } },
  };
}

/**
 * Turn what the ordinary forms just made into linked halves:
 *  - a NEW transfer between the two files (typed in, or a confirmed month);
 *  - a recurring transfer between them;
 *  - a month of the OTHER person's contribution confirmed here: its joint half
 *    is marked as theirs, and their own device adds their half.
 * An existing transfer whose leg has been moved to the other file is left as it
 * is, and the split then refuses it. Safe to run twice.
 */
export function linkAcross(ledger, before, { jointIds, person, today }) {
  if (!jointIds.size || !person) return ledger;
  const knownTransfers = new Set(before.transactions.map((t) => t.transferId).filter(Boolean));
  const knownTx = new Set(before.transactions.map((t) => t.id));
  const byTransfer = new Map();
  for (const t of ledger.transactions) {
    if (!t.transferId || isCrossTransfer(t) || knownTransfers.has(t.transferId)) continue;
    byTransfer.set(t.transferId, [...(byTransfer.get(t.transferId) ?? []), t]);
  }
  const swap = new Map(); // old tx id -> linked half
  const gone = new Set(); // transfer records no longer needed
  for (const [transferId, legs] of byTransfer) {
    const p = legs.find((t) => !jointIds.has(t.accountId));
    const j = legs.find((t) => jointIds.has(t.accountId));
    if (legs.length !== 2 || !p || !j) continue;
    // a confirmed month keeps the plain `sched:` id in the joint file, where its item lives
    const scheduled = Boolean(p.scheduledItemId);
    const id = scheduled ? transferId : p.id;
    const made = halves(p, j, { id, person });
    swap.set(p.id, scheduled ? { ...made.p, id: otherHalfId(id) } : made.p);
    swap.set(j.id, { ...made.j, id: scheduled ? id : otherHalfId(id) });
    gone.add(transferId);
  }
  const items = new Map(ledger.scheduledItems.filter((r) => r.recordType === 'recurring').map((r) => [r.id, r]));
  for (const t of ledger.transactions) {
    const l = items.get(t.scheduledItemId)?.link;
    if (knownTx.has(t.id) || swap.has(t.id) || t.link || !jointIds.has(t.accountId) || l?.ledger !== 'personal' || l.person === person) continue;
    swap.set(t.id, { ...t, link: { id: t.id, ledger: 'personal', accountId: l.accountId, person: l.person, rev: 1 } });
  }
  const crosses = (r) => r.recordType === 'recurring' && r.kind === 'transfer' && !r.link && jointIds.has(r.accountId) !== jointIds.has(r.toAccountId);
  const newItems = ledger.scheduledItems.some(crosses);
  if (!swap.size && !newItems) return ledger;
  const next = touch({
    ...ledger,
    transactions: ledger.transactions.map((t) => swap.get(t.id) ?? t),
    transfers: ledger.transfers.filter((tr) => !gone.has(tr.id)),
    scheduledItems: !newItems ? ledger.scheduledItems : ledger.scheduledItems.map((r) => (crosses(r)
      ? { ...r, link: { ledger: 'personal', accountId: jointIds.has(r.accountId) ? r.toAccountId : r.accountId, person, since: today } } : r)),
  });
  return gone.size || newItems ? withPerson(next, person) : next;
}

// ------------------------------------------------------------------ pairs in the two real ledgers

/** Linked halves by link id: Map id -> { p, j } (either may be missing). */
export function linkPairs(personalTxs, jointTxs) {
  const out = new Map();
  const at = (id) => { if (!out.has(id)) out.set(id, { p: null, j: null }); return out.get(id); };
  for (const t of personalTxs) if (isPersonalHalf(t)) at(t.link.id).p = t;
  for (const t of jointTxs) if (isJointHalf(t)) at(t.link.id).j = t;
  return out;
}

const withoutNote = ({ note, ...link }) => link; // eslint-disable-line no-unused-vars

/**
 * After a change, before saving: move each changed pair's `rev` on, so the
 * other devices can tell which half to follow. Entries nobody changed are
 * returned exactly as they were.
 */
export function stampRevs(next, prev) {
  const was = linkPairs(prev.personal, prev.joint);
  const swap = new Map();
  for (const [id, { p, j }] of linkPairs(next.personal, next.joint)) {
    const p0 = was.get(id)?.p;
    const j0 = was.get(id)?.j;
    const pMoved = Boolean(p && p0 && (!sameMoney(p, p0) || p.description !== p0.description));
    const jText = Boolean(j && j0 && j.description !== j0.description);
    const jMoved = Boolean(j && j0 && (!sameMoney(j, j0) || jText));
    if (!pMoved && !jMoved) continue;
    const top = Math.max(rev(p), rev(j), rev(p0), rev(j0)) + 1;
    const stepped = Boolean(p && j && inStep(p, j));
    if (jMoved) swap.set(j, { ...j, link: { ...j.link, rev: top, ...(jText ? { textRev: top } : {}) } });
    if (pMoved || (jMoved && stepped)) {
      // follows the joint half when they agree; on its own it stays behind, and shows as a mismatch
      swap.set(p, { ...p, link: { ...withoutNote(p.link), rev: stepped ? (jMoved ? top : rev(j)) : rev(p) } });
    }
  }
  const apply = (list) => (swap.size ? list.map((t) => swap.get(t) ?? t) : list);
  return { personal: apply(next.personal), joint: apply(next.joint) };
}

/**
 * Bring this person's own halves into line with the joint file, once both files
 * have synced:
 *  - a correction made on the joint side is carried to their half, unless they
 *    have ticked theirs off against their bank with the old figure;
 *  - a month of their contribution confirmed by the other person gets its half.
 * Only ever changes personal entries. Every device of theirs works out the same.
 *
 * `seen` = ids of personal halves this device has held since it opened. One of
 * those that is now gone was deleted, and the joint file's deletion may still be
 * on its way, so it isn't added back.
 * @returns {{ personal: object, updated: number, added: number }}
 */
export function settleLinks(personal, joint, person, { seen = new Set() } = {}) {
  if (!joint || !person) return { personal, updated: 0, added: 0 };
  const swap = new Map();
  const add = [];
  let updated = 0;
  const personalIds = new Set(personal.accounts.map((a) => a.id));
  for (const { p, j } of linkPairs(personal.transactions, joint.transactions).values()) {
    if (!j || j.link.person !== person) continue;
    if (!p) {
      if (!j.scheduledItemId || j.link.solo || !personalIds.has(j.link.accountId)) continue;
      const half = missingHalf(j, { joint, note: { kind: 'added' } });
      if (!seen.has(half.id) && !personal.transactions.some((t) => t.id === half.id)) add.push(half);
      continue;
    }
    if (rev(j) <= rev(p)) continue;
    const moved = !inStep(p, j);
    if (moved && p.reconciled) continue;
    const text = (j.link.textRev ?? 0) > rev(p) ? j.description : p.description;
    const link = { ...withoutNote(p.link), rev: rev(j), ...(moved ? { note: { kind: 'updated', amount: p.amount, date: p.date } } : p.link.note ? { note: p.link.note } : {}) };
    swap.set(p.id, fitExpense({
      ...p, amount: j.amount, date: j.date, direction: opposite(j.direction), description: text,
      envelopeSplits: fitSplits(p.envelopeSplits, j.amount), link,
    }));
    if (moved) updated++;
  }
  if (!swap.size && !add.length) return { personal, updated: 0, added: 0 };
  const next = touch({ ...personal, transactions: [...personal.transactions.map((t) => swap.get(t.id) ?? t), ...add] });
  return { personal: add.length ? withPerson(next, person) : next, updated, added: add.length };
}

/** The half that isn't there, made from the one that is (`joint` = the joint or combined ledger, for envelopes). */
function missingHalf(t, { joint = null, person = null, note = null } = {}) {
  const fromJoint = isJointHalf(t);
  const item = joint?.scheduledItems.find((r) => r.id === t.scheduledItemId);
  const splits = !fromJoint ? null : item?.link?.envelopeSplits ?? (item?.kind === 'transfer' ? item.envelopeSplits : null) ?? null;
  return {
    id: otherHalfId(t.id),
    accountId: t.link.accountId,
    date: t.date,
    amount: t.amount,
    direction: opposite(t.direction),
    description: t.description,
    category: null,
    kind: 'transaction',
    transferId: null,
    envelopeSplits: fitSplits(splits, t.amount),
    scheduledItemId: t.scheduledItemId ?? null,
    ...(t.scheduledPeriod ? { scheduledPeriod: t.scheduledPeriod } : {}),
    isProjected: false,
    link: fromJoint
      ? { id: t.link.id, ledger: 'joint', accountId: t.accountId, rev: rev(t), ...(note ? { note } : {}) }
      : { id: t.link.id, ledger: 'personal', accountId: t.accountId, person, rev: rev(t) },
  };
}

// ------------------------------------------------------------------ what the screens say about a half

/**
 * For every linked entry that isn't simply a matching pair:
 *   { kind: 'mismatch', p, j }   the two halves differ
 *   { kind: 'missing' }          this person's own half has no joint half (only once the joint file has synced)
 *   { kind: 'missing-own' }      a month confirmed by an older version: the joint half only
 *   { kind: 'person', name, person }   the joint half of someone's transfer
 *   { kind: 'updated' | 'added', … }   this device changed or added this person's half
 * @returns {Map<string, object>} by entry id
 */
export function linkInfo(personal, joint, { person, jointSynced }) {
  const out = new Map();
  if (!joint) return out;
  const names = peopleNames(joint);
  const jointIds = new Set(joint.accounts.map((a) => a.id));
  for (const { p, j } of linkPairs(personal.transactions, joint.transactions).values()) {
    if (p && j) {
      if (!inStep(p, j)) {
        // this half is newer and the joint one hasn't arrived yet: wait for it
        if (rev(p) > rev(j) && !jointSynced) continue;
        for (const t of [p, j]) out.set(t.id, { kind: 'mismatch', p, j });
      } else if (p.link.note && !p.reconciled) out.set(p.id, p.link.note);
    } else if (p) {
      if (jointSynced && jointIds.has(p.link.accountId)) out.set(p.id, { kind: 'missing' });
    } else {
      out.set(j.id, { kind: 'person', person: j.link.person, name: names[j.link.person] ?? null });
    }
  }
  const mine = new Map(joint.scheduledItems.filter((r) => r.link?.person === person).map((r) => [r.id, r]));
  const have = new Set(personal.transactions.map((t) => `${t.scheduledItemId}|${t.scheduledPeriod}`));
  for (const t of joint.transactions) {
    const item = mine.get(t.scheduledItemId);
    if (item && !t.link && item.link.since && t.date >= item.link.since && !have.has(`${t.scheduledItemId}|${t.scheduledPeriod}`)) out.set(t.id, { kind: 'missing-own' });
  }
  return out;
}

// ------------------------------------------------------------------ putting pairs right (combined ledger)

const halfOf = (ledger, linkId, side) => ledger.transactions.find((t) => t.link?.id === linkId && t.link.ledger === (side === 'joint' ? 'personal' : 'joint'));
const pairUp = (ledger, a, b) => ({ ...ledger, transactions: ledger.transactions.map((t) => (t.id === a || t.id === b ? { ...t, transferId: XLINK + t.link.id } : t)) });

/** Make the halves match, following the one chosen ('joint' | 'personal'). A ticked half that changes is unticked. */
export function matchHalves(ledger, linkId, follow) {
  const j = halfOf(ledger, linkId, 'joint');
  const p = halfOf(ledger, linkId, 'personal');
  if (!j || !p) throw new Error('One half is missing');
  const [src, dst] = follow === 'joint' ? [j, p] : [p, j];
  return pairUp(updateTransaction(ledger, dst.id, { amount: src.amount, date: src.date, direction: opposite(src.direction) }), j.id, p.id);
}

/** "Add joint half", or this person's own half for a month an older version confirmed. */
export function addMissingHalf(ledger, id, { jointIds, person }) {
  let t = ledger.transactions.find((x) => x.id === id);
  if (!t) throw new Error('Transaction not found');
  if (!t.link) {
    // shown to its owner as a transfer, so the account is the item's other side
    const item = ledger.scheduledItems.find((r) => r.id === t.scheduledItemId);
    if (!item?.link) throw new Error('This entry isn’t linked');
    t = { ...t, link: { id: t.id, ledger: 'personal', accountId: item.link.accountId, person, rev: 1 } };
  }
  if (!ledger.accounts.some((a) => a.id === t.link.accountId)) throw new Error('The other account isn’t here any more');
  const half = missingHalf(t, { joint: ledger, person });
  if (jointIds.has(t.accountId) === jointIds.has(half.accountId) || ledger.transactions.some((x) => x.id === half.id)) throw new Error('The other half is already there');
  const next = touch({ ...ledger, transactions: [...ledger.transactions.map((x) => (x.id === id ? t : x)), half] });
  return pairUp(next, t.id, half.id);
}

/**
 * Delete one half only. The joint half left behind is marked `solo`, so its
 * owner's devices don't add theirs again; a personal half left behind becomes a
 * plain entry. (Someone deleting the OTHER person's joint half can't touch their
 * file: it then shows as "joint half missing" on their device.)
 */
export function deleteHalf(ledger, id) {
  const t = ledger.transactions.find((x) => x.id === id);
  if (!t?.link) return deleteTransaction(ledger, id);
  const other = ledger.transactions.find((x) => x.id !== id && x.link?.id === t.link.id);
  return touch({
    ...ledger,
    transactions: ledger.transactions.filter((x) => x.id !== id).map((x) => {
      if (x !== other) return x;
      if (isJointHalf(x)) return { ...x, transferId: null, link: { ...x.link, solo: true } };
      const { link, ...rest } = x; // eslint-disable-line no-unused-vars
      return { ...rest, transferId: null };
    }),
  });
}

// ------------------------------------------------------------------ "Link these" (combined ledger)

const dayNo = (iso) => Date.parse(`${iso}T00:00:00Z`) / 86400000;

/**
 * Entries typed separately that look like two halves of one transfer, each used
 * once, closest first. Money out of a joint account is matched only to the
 * penny: any bill might otherwise resemble some unrelated money in. Spending on
 * a credit card is never a payment to the joint account. `skip` holds the pairs
 * ("pId|jId") and recurring items (id) this person has said no to.
 * @returns {{ p: object, j: object }[]} oldest first
 */
export function linkCandidates(ledger, { jointIds, person, skip = new Set() }) {
  const free = (t) => t.kind === 'transaction' && !t.link && !t.transferId && !t.isProjected && !t.ringFenceOf && !t.ticketId;
  const items = new Map(ledger.scheduledItems.filter((r) => r.recordType === 'recurring').map((r) => [r.id, r]));
  const theirs = (t) => { const l = items.get(t.scheduledItemId)?.link; return Boolean(l && l.person !== person); };
  const types = new Map(ledger.accounts.map((a) => [a.id, a.type]));
  const own = ledger.transactions.filter((t) => free(t) && !jointIds.has(t.accountId));
  const shared = ledger.transactions.filter((t) => free(t) && jointIds.has(t.accountId) && !theirs(t));
  const all = [];
  for (const j of shared) {
    for (const p of own) {
      if (p.direction === j.direction || (p.direction === 'debit' && ['loan', 'credit'].includes(types.get(p.accountId)))) continue;
      if (skip.has(`${p.id}|${j.id}`)) continue;
      const pence = Math.abs(p.amount - j.amount);
      const days = Math.abs(dayNo(p.date) - dayNo(j.date));
      if (pence > (j.direction === 'credit' ? LINK_LEEWAY_PENCE : 0) || days > LINK_LEEWAY_DAYS) continue;
      all.push({ p, j, pence, days });
    }
  }
  all.sort((a, b) => a.pence - b.pence || a.days - b.days || a.j.date.localeCompare(b.j.date));
  const used = new Set();
  const out = [];
  for (const { p, j } of all) {
    if (used.has(p.id) || used.has(j.id)) continue;
    used.add(p.id).add(j.id);
    out.push({ p, j });
  }
  return out.sort((a, b) => a.j.date.localeCompare(b.j.date));
}

/** Link one pair; both take the chosen half's amount and date. Each keeps its own wording. */
export function linkEntries(ledger, pId, jId, follow, { person }) {
  const find = (id) => ledger.transactions.find((t) => t.id === id);
  const made = halves(find(pId), find(jId), { id: pId, person });
  const linked = touch(withPerson({ ...ledger, transactions: ledger.transactions.map((t) => (t.id === pId ? { ...made.p, transferId: null } : t.id === jId ? { ...made.j, transferId: null } : t)) }, person));
  return inStep(made.p, made.j) ? pairUp(linked, pId, jId) : matchHalves(linked, pId, follow);
}

/**
 * This person's own recurring payments that really go to a joint account: a
 * confirmed entry is linked to one, or looks like it should be. Each with the
 * joint file's own unlinked items it could be joined to. With no such item, a
 * yearly payment isn't offered: one birthday paid through the joint account
 * doesn't make it a regular contribution.
 * @returns {{ item: object, jointAccountId: string, matches: object[] }[]}
 */
export function itemCandidates(ledger, { jointIds, person, skip = new Set() }) {
  const pairs = linkCandidates(ledger, { jointIds, person, skip });
  const items = ledger.scheduledItems.filter((r) => r.recordType === 'recurring');
  const unlinked = items.filter((r) => jointIds.has(r.accountId) && r.kind === 'in' && !r.link);
  const out = [];
  for (const item of items) {
    if (item.kind !== 'out' || jointIds.has(item.accountId) || skip.has(item.id)) continue;
    const entry = ledger.transactions.filter((t) => t.scheduledItemId === item.id && isPersonalHalf(t)).at(-1);
    const close = pairs.filter(({ p }) => p.scheduledItemId === item.id).at(-1);
    const matches = unlinked.filter((r) => Math.abs(r.amount - item.amount) <= LINK_LEEWAY_PENCE);
    const jointAccountId = entry?.link.accountId ?? close?.j.accountId ?? matches[0]?.accountId;
    if (!jointAccountId || (!matches.length && item.everyMonths >= 12)) continue;
    // the joint item whose months these entries were paired with comes first
    const partner = entry && halfOf(ledger, entry.link.id, 'joint')?.scheduledItemId;
    const likely = partner ?? close?.j.scheduledItemId;
    matches.sort((a, b) => (b.id === likely) - (a.id === likely) || Math.abs(a.amount - item.amount) - Math.abs(b.amount - item.amount));
    out.push({ item, jointAccountId, matches });
  }
  return out;
}

/**
 * Make one of this person's recurring payments a shared contribution.
 *  - with `jointItemId`: that joint item is kept (its amount and dates) and the
 *    personal one ends. Entries already confirmed stay as they are. A month that
 *    only one side had confirmed gets its other half, or it would drop out of
 *    the side still waiting for it.
 *  - without: the personal item moves into the joint file as it stands.
 */
export function shareItem(ledger, itemId, { jointItemId = null, jointAccountId, description = null }, { jointIds, person, today, holidays }) {
  const item = ledger.scheduledItems.find((r) => r.id === itemId);
  if (!item) throw new Error('Recurring item not found');
  const as = (r) => ({ ...r, kind: 'transfer', accountId: item.accountId, toAccountId: r.kind === 'in' ? r.accountId : jointAccountId,
    envelopeSplits: item.envelopeSplits?.length === 1 ? [{ ...item.envelopeSplits[0], amount: r.amount }] : r.id === item.id ? item.envelopeSplits : null,
    description: (description ?? '').trim() || r.description,
    link: { ledger: 'personal', accountId: item.accountId, person, since: today } });
  if (!jointItemId) {
    return touch(withPerson({ ...ledger, scheduledItems: ledger.scheduledItems.map((r) => (r.id === itemId ? as(r) : r)) }, person));
  }
  const kept = ledger.scheduledItems.find((r) => r.id === jointItemId);
  if (!kept || !jointIds.has(kept.accountId) || kept.link) throw new Error('That joint item can’t be used');
  const halfDone = oneSidedMonths(ledger, item, kept, { today, holidays });
  let next = touch(withPerson({
    ...ledger,
    scheduledItems: ledger.scheduledItems.filter((r) => r.id !== itemId && r.itemId !== itemId).map((r) => (r.id === jointItemId ? as(r) : r)),
  }, person));
  for (const t of halfDone) {
    // both halves end up as that month of the kept item
    const month = { scheduledItemId: kept.id, scheduledPeriod: t.scheduledPeriod };
    const inJoint = jointIds.has(t.accountId);
    const link = { id: t.id, ledger: inJoint ? 'personal' : 'joint', accountId: inJoint ? item.accountId : kept.accountId, ...(inJoint ? { person } : {}), rev: 1 };
    next = { ...next, transactions: next.transactions.map((x) => (x.id === t.id ? { ...x, ...month, link } : x)) };
    next = addMissingHalf(next, t.id, { jointIds, person });
  }
  return next;
}

/** Confirmed entries of either item, to today, for a month the other one is still waiting for. */
export function oneSidedMonths(ledger, item, kept, { today, holidays }) {
  const due = projections(ledger, today, holidays).filter((p) => !p.skipped);
  const waiting = (id) => new Set(due.filter((p) => p.itemId === id).map((p) => p.period));
  const mine = waiting(item.id);
  const shared = waiting(kept.id);
  return ledger.transactions.filter((t) => !t.link && ((t.scheduledItemId === kept.id && mine.has(t.scheduledPeriod))
    || (t.scheduledItemId === item.id && shared.has(t.scheduledPeriod))));
}
