/**
 * v0.14 joint account: a second ledger in its own Drive file
 * (My Drive/Finance Joint/joint.json), kept completely apart from the
 * personal one: its own local copy, sync engine, backups and clashes.
 *
 * For drawing, the app COMBINES the two into one display ledger (joint
 * accounts first) so every existing screen works unchanged. Every change made
 * to that combined copy is SPLIT back here: each record goes to the ledger that
 * owns its account, and only a ledger that really changed is saved.
 *
 * Rules the split enforces (see JOINT-STAGE1-DESIGN.md):
 *  - A transfer, recurring item or setting that points at an account in the
 *    OTHER file is refused — otherwise the next merge would quietly turn a
 *    cross-file transfer into two loose entries. The one way across is `link`
 *    (v0.16.0, lib/links.js), which is checked here.
 *  - A change can never remove the joint account itself.
 * Pure functions, no I/O.
 */
import { emptyLedger, addAccount } from './ops.js';
import { fingerprint } from './sync-core.js';
import { XLINK, inStep, isCrossTransfer, linkPairs, showItem, storeItem, stampRevs } from './links.js';

export const JOINT_FOLDER_NAME = 'Finance Joint';
export const JOINT_FILE_NAME = 'joint.json';
export const JOINT_LEDGER_NAME = 'Joint';
export const JOINT_INSTITUTION = 'joint';
export const JOINT_ACCOUNT_NAME = 'Joint account';

export class CrossLedgerError extends Error {
  constructor(message) { super(message); this.name = 'CrossLedgerError'; }
}

export function emptyJointLedger() {
  return { ...emptyLedger(), name: JOINT_LEDGER_NAME };
}

/** A ledger file is the joint one by its name (exports and backups carry it). */
export const isJointLedger = (ledger) => ledger?.name === JOINT_LEDGER_NAME;

export function addJointAccount(ledger, { openingBalance, openingDate, name = JOINT_ACCOUNT_NAME }) {
  if (ledger.accounts.length) throw new Error('The joint file already has its account');
  return addAccount(ledger, { name, type: 'current', institution: JOINT_INSTITUTION, openingBalance, openingDate }).ledger;
}

/**
 * The ledger the screens draw from. Never saved.
 * v0.16.0: `person` (this device's person, links.js) makes matching linked halves
 * read as one transfer and their own recurring contributions as transfers.
 * `after` = id of the personal account the joint accounts follow (this device's
 * choice); none, or one that has gone, puts them first.
 */
export function combineLedgers(personal, joint, { person = null, after = null } = {}) {
  if (!joint) return personal;
  const personalIds = new Set(personal.accounts.map((a) => a.id));
  const at = personal.accounts.findIndex((a) => a.id === after) + 1;
  const paired = new Map();
  for (const [id, { p, j }] of linkPairs(personal.transactions, joint.transactions)) {
    if (p && j && inStep(p, j)) { paired.set(p, XLINK + id); paired.set(j, XLINK + id); }
  }
  const show = (t) => (paired.has(t) ? { ...t, transferId: paired.get(t) } : t);
  // an item that has just moved to the joint file can briefly be in both: the joint one counts
  const jointItems = new Set(joint.scheduledItems.map((r) => r.id));
  return {
    ...personal,
    accounts: [...personal.accounts.slice(0, at), ...joint.accounts, ...personal.accounts.slice(at)],
    transactions: [...personal.transactions.map(show), ...joint.transactions.map(show)],
    transfers: [...personal.transfers, ...joint.transfers],
    scheduledItems: [...personal.scheduledItems.filter((r) => !jointItems.has(r.id)), ...joint.scheduledItems.map((r) => showItem(r, person, personalIds))],
  };
}

/**
 * v0.16.0: ▲/▼ in the accounts list. The joint accounts move as one group, and
 * only this device's position for them changes. Your own accounts swap among
 * themselves; stepping past the joint group moves the group instead.
 * @returns {{ order: string[]|null, after: string|null }} order = a new order for your own accounts, or null
 */
export function moveInDisplay(accounts, jointIds, id, delta) {
  const own = accounts.filter((a) => !jointIds.has(a.id)).map((a) => a.id);
  const first = accounts.findIndex((a) => jointIds.has(a.id));
  const slot = first < 0 ? 0 : accounts.slice(0, first).length; // how many of your own come before the group
  const afterSlot = (n, order = own) => (n > 0 ? order[n - 1] : null);
  const same = { order: null, after: afterSlot(slot) };
  if (jointIds.has(id)) {
    const n = slot + delta;
    return n < 0 || n > own.length ? same : { order: null, after: afterSlot(n) };
  }
  const i = own.indexOf(id);
  if (jointIds.size && ((delta < 0 && i === slot) || (delta > 0 && i === slot - 1))) return { order: null, after: afterSlot(slot - delta) };
  const k = i + delta;
  if (i < 0 || k < 0 || k >= own.length) return same;
  const order = [...own];
  [order[i], order[k]] = [order[k], order[i]];
  return { order, after: afterSlot(slot, order) };
}

/** Every `…AccountId` field on a record except `accountId` (which decides the owner). */
function otherAccountRefs(rec) {
  return Object.entries(rec).filter(([k, v]) => k !== 'accountId' && /AccountId$/.test(k) && typeof v === 'string').map(([, v]) => v);
}

/**
 * Split a changed combined ledger back into its two files.
 * @returns {{ personal: object, joint: object, personalChanged: boolean, jointChanged: boolean }}
 * @throws {CrossLedgerError} when the change would link the two files
 */
export function splitLedger(shown, { personal, joint }) {
  const jointIds = new Set(joint.accounts.map((a) => a.id));
  // v0.16.0: take the display-only links off again
  const combined = {
    ...shown,
    transactions: shown.transactions.map((t) => (isCrossTransfer(t) ? { ...t, transferId: null } : t)),
    scheduledItems: shown.scheduledItems.map((r) => storeItem(r, jointIds)),
  };
  const personalIds = new Set(combined.accounts.map((a) => a.id).filter((id) => !jointIds.has(id)));
  const isJointAcc = (id) => jointIds.has(id);

  const recurringOwner = new Map();
  for (const r of combined.scheduledItems) if (r.recordType === 'recurring') recurringOwner.set(r.id, isJointAcc(r.accountId));
  const wasJoint = new Set(joint.scheduledItems.map((r) => r.id));
  const scheduledIsJoint = (r) => {
    if (r.recordType === 'recurring') return isJointAcc(r.accountId);
    if (r.recordType === 'occurrence') return recurringOwner.get(r.itemId) ?? wasJoint.has(r.id);
    return false; // settings records (ticket purchases) are personal
  };

  const out = { personal: { accounts: [], transactions: [], transfers: [], scheduledItems: [] }, joint: { accounts: [], transactions: [], transfers: [], scheduledItems: [] } };
  const place = (key, rec, inJoint, what) => {
    const others = inJoint ? personalIds : jointIds;
    if (otherAccountRefs(rec).some((id) => others.has(id))) {
      throw new CrossLedgerError(`${what} can’t point at an account in the other file. Enter it as a new transfer instead.`);
    }
    // the one allowed reference across: it must name the other file, and an account that isn't in this one
    const l = rec.link;
    if (l?.accountId && (l.ledger !== (inJoint ? 'personal' : 'joint') || (inJoint ? jointIds : personalIds).has(l.accountId))) {
      throw new CrossLedgerError(`${what} has a link that doesn’t point at the other file.`);
    }
    out[inJoint ? 'joint' : 'personal'][key].push(rec);
  };

  for (const a of combined.accounts) (isJointAcc(a.id) ? out.joint : out.personal).accounts.push(a);
  for (const t of combined.transactions) place('transactions', t, isJointAcc(t.accountId), 'An entry');
  for (const tr of combined.transfers) place('transfers', tr, isJointAcc(tr.fromAccountId), 'A transfer');
  for (const r of combined.scheduledItems) place('scheduledItems', r, scheduledIsJoint(r), r.recordType === 'recurring' ? 'A recurring item' : 'A setting');

  // both legs of a transfer must land in the same file
  const legOwner = new Map();
  for (const t of combined.transactions) {
    if (!t.transferId) continue;
    const j = isJointAcc(t.accountId);
    if (legOwner.has(t.transferId) && legOwner.get(t.transferId) !== j) {
      throw new CrossLedgerError('This transfer can’t be moved between your own accounts and a joint one. Delete it and enter it as a new transfer.');
    }
    legOwner.set(t.transferId, j);
  }

  if (joint.accounts.length && !out.joint.accounts.length) {
    throw new CrossLedgerError('The Joint account can’t be removed here. Turn the joint account off in ⚙ instead.');
  }

  const stamped = stampRevs({ personal: out.personal.transactions, joint: out.joint.transactions }, { personal: personal.transactions, joint: joint.transactions });
  out.personal.transactions = stamped.personal;
  out.joint.transactions = stamped.joint;

  const nextPersonal = { ...personal, ...out.personal };
  const nextJoint = { ...joint, ...out.joint };
  const personalChanged = fingerprint(nextPersonal) !== fingerprint(personal);
  const jointChanged = fingerprint(nextJoint) !== fingerprint(joint);
  return {
    personal: personalChanged ? { ...nextPersonal, lastModified: combined.lastModified } : personal,
    joint: jointChanged ? { ...nextJoint, lastModified: combined.lastModified } : joint,
    personalChanged,
    jointChanged,
  };
}

/** Accounts in the same file as `accountId`. */
export function sameLedgerAccounts(accounts, accountId, jointIds) {
  const j = jointIds.has(accountId);
  return accounts.filter((a) => jointIds.has(a.id) === j);
}
