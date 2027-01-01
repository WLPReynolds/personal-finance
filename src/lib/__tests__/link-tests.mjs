// Run with: node src/lib/__tests__/link-tests.mjs
// v0.16.0 linked transfers between a person's own accounts and a joint one:
// two people (two personal files, one joint file), and two devices for one of them.
import assert from 'node:assert/strict';
import { emptyLedger, addAccount, addTransaction, updateTransaction, deleteTransaction, counterpartOf, balanceAsOf, updateAccount } from '../ops.js';
import { addRecurring, updateRecurring, setOccurrence, confirmOccurrence, withProjections, recurringItems } from '../schedule.js';
import { setReconciled } from '../reconcile.js';
import { emptyJointLedger, addJointAccount, combineLedgers, splitLedger, moveInDisplay, CrossLedgerError } from '../joint.js';
import {
  personIdOf, setPersonName, linkAcross, settleLinks, linkInfo, matchHalves, addMissingHalf, deleteHalf,
  linkCandidates, linkEntries, itemCandidates, shareItem, otherHalfId, inStep,
} from '../links.js';
import { buildGridRows } from '../grid.js';
import { fingerprint, prepareMerge, repairLedger } from '../sync-core.js';
import { spentThisMonth, comingUp } from '../month-card.js';
import { coverPlans } from '../cover.js';
import { createSyncEngine } from '../sync-engine.js';
import { createFakeDrive, createFakeAuth, createFakeStore } from './fake-drive.mjs';
import { JOINT_FOLDER_NAME, JOINT_FILE_NAME } from '../joint.js';

let passed = 0;
let failed = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);
const HOLS = new Set();
const TODAY = '2027-01-10';

/** One person's device: their personal ledger plus a copy of the joint one. */
class Device {
  constructor(personal, joint) { this.personal = personal; this.joint = joint; this.seen = new Set(personal.transactions.map((t) => t.id)); }
  get person() { return personIdOf(this.personal); }
  get jointIds() { return new Set(this.joint.accounts.map((a) => a.id)); }
  get ctx() { return { jointIds: this.jointIds, person: this.person, today: TODAY, holidays: HOLS }; }
  get view() { return combineLedgers(this.personal, this.joint, { person: this.person }); }
  /** What the app's commit does. */
  do(fn) {
    const before = this.view;
    const r = splitLedger(linkAcross(fn(before, this.ctx), before, this.ctx), { personal: this.personal, joint: this.joint });
    this.personal = r.personal; this.joint = r.joint;
    for (const t of this.personal.transactions) this.seen.add(t.id);
    for (const l of [this.personal, this.joint]) assert.ok(!JSON.stringify(l).includes('xlnk:'), 'no display id is ever saved');
    for (const l of [this.personal, this.joint]) assert.equal(fingerprint(repairLedger(l)), fingerprint(l), 'a sync would leave both files as they are');
    return r;
  }
  /** Joint file arrives from the other person, then the after-sync step runs. */
  take(other) { this.joint = other.joint; const r = settleLinks(this.personal, this.joint, this.person, { seen: this.seen }); this.personal = r.personal; return r; }
  info(jointSynced = true) { return linkInfo(this.personal, this.joint, { person: this.person, jointSynced }); }
  own(text) { return this.personal.transactions.find((t) => t.description === text); }
  shared(text) { return this.joint.transactions.find((t) => t.description === text); }
}

function personal(name) {
  const r = addAccount({ ...emptyLedger() }, { name, type: 'current', institution: 'other', openingBalance: 500000, openingDate: '2026-10-01' });
  return { ledger: r.ledger, account: r.account };
}
function couple({ second = false } = {}) {
  const w = personal('Current Account');
  const a = personal('Alison current');
  let joint = addJointAccount(emptyJointLedger(), { openingBalance: 100000, openingDate: '2026-10-01' });
  let savings = null;
  if (second) ({ ledger: joint, account: savings } = addAccount(joint, { name: 'Joint savings', type: 'savings', institution: 'joint', openingBalance: 0, openingDate: '2026-10-01' }));
  return { wayne: new Device(w.ledger, joint), alison: new Device(a.ledger, joint), wAcc: w.account, aAcc: a.account, jAcc: joint.accounts[0], savings };
}
const pay = (from, to, o = {}) => (l) => addTransaction(l, { accountId: from.id, counterpartAccountId: to.id, date: '2027-01-05', amount: 15000, direction: 'debit', description: 'To bills', ...o });
const monthly = (o) => ({ description: 'Bills', kind: 'transfer', amount: 50000, everyMonths: 1, day: 5, startDate: '2027-01-01', endDate: null, shift: 'none', toAccountId: null, ...o });
const projected = (l, to = '2027-02-28') => withProjections(l, to, HOLS).transactions.filter((t) => t.isProjected);

console.log('a linked transfer');
test('stored as two plain halves, one in each file; shown as one row', () => {
  const s = couple();
  s.wayne.do(pay(s.wAcc, s.jAcc));
  const p = s.wayne.own('To bills');
  const j = s.wayne.shared('To bills');
  assert.equal(p.transferId, null);
  assert.equal(j.transferId, null);
  assert.equal(j.id, otherHalfId(p.id));
  assert.deepEqual(p.link, { id: p.id, ledger: 'joint', accountId: s.jAcc.id, rev: 1 });
  assert.deepEqual(j.link, { id: p.id, ledger: 'personal', accountId: s.wAcc.id, person: s.wayne.person, rev: 1 });
  assert.equal(s.wayne.personal.transfers.length + s.wayne.joint.transfers.length, 0);
  const rows = buildGridRows(s.wayne.view, s.wayne.view.accounts);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].isTransfer, true);
  assert.equal(counterpartOf(s.wayne.view, s.wayne.view.transactions.find((t) => t.id === p.id)).id, j.id);
});
test('out of the joint account, and entered from the joint side', () => {
  const s = couple();
  s.wayne.do(pay(s.jAcc, s.wAcc, { description: 'Back' }));
  s.wayne.do(pay(s.jAcc, s.wAcc, { direction: 'credit', description: 'In' }));
  assert.equal(s.wayne.own('Back').direction, 'credit');
  assert.equal(s.wayne.shared('Back').direction, 'debit');
  assert.equal(s.wayne.own('In').direction, 'debit');
  assert.equal(s.wayne.view.transactions.filter((t) => t.transferId).length, 4);
});
test('opening and saving with nothing changed writes neither file', () => {
  const s = couple();
  s.wayne.do(pay(s.wAcc, s.jAcc));
  s.wayne.do((l) => addRecurring(l, monthly({ accountId: s.wAcc.id, toAccountId: s.jAcc.id })).ledger);
  const r = s.wayne.do((l) => l);
  assert.equal(r.personalChanged, false);
  assert.equal(r.jointChanged, false);
});
test('editing your half changes both; the month card doesn’t call it spending but still lists it as due', () => {
  const s = couple();
  s.wayne.do(pay(s.wAcc, s.jAcc));
  s.wayne.do((l) => updateTransaction(l, s.wayne.own('To bills').id, { amount: 14937, date: '2027-01-12' }));
  for (const t of [s.wayne.own('To bills'), s.wayne.shared('To bills')]) {
    assert.equal(t.amount, 14937); assert.equal(t.date, '2027-01-12'); assert.equal(t.link.rev, 2);
  }
  assert.equal(spentThisMonth(s.wayne.view, [s.wAcc.id], '2027-01-31'), 0);
  assert.equal(comingUp(s.wayne.view, TODAY).length, 0);
  assert.equal(comingUp(s.wayne.view, TODAY, 7, s.wayne.jointIds).length, 1);
});
test('an existing transfer can’t be moved to the other file; a link must point at the other file', () => {
  const s = couple();
  const two = addAccount(s.wayne.personal, { name: 'Savings', type: 'savings', institution: 'other', openingBalance: 0, openingDate: '2026-10-01' });
  s.wayne.personal = two.ledger;
  s.wayne.do(pay(s.wAcc, two.account, { description: 'Own' }));
  assert.throws(() => s.wayne.do((l) => updateTransaction(l, l.transactions.find((t) => t.description === 'Own' && t.direction === 'credit').id, { accountId: s.jAcc.id })), CrossLedgerError);
  s.wayne.do(pay(s.wAcc, s.jAcc));
  assert.throws(() => s.wayne.do((l) => ({ ...l, transactions: l.transactions.map((t) => (t.link?.ledger === 'joint' ? { ...t, link: { ...t.link, accountId: s.wAcc.id } } : t)) })), CrossLedgerError);
});
test('a loan account can’t pay the joint account; Sad Bank ignores money coming from a joint account', () => {
  const s = couple();
  const loan = addAccount(s.wayne.personal, { name: 'Loan', type: 'loan', institution: 'other', openingBalance: -1000, openingDate: '2026-10-01' });
  s.wayne.personal = loan.ledger;
  assert.throws(() => s.wayne.do(pay(loan.account, s.jAcc)), /loan/);
  s.wayne.do(pay(s.jAcc, s.wAcc, { description: 'For sad bank', date: '2027-01-20' }));
  s.wayne.do(pay(s.jAcc, loan.account, { description: 'Repay' }));
  assert.throws(() => updateTransaction(s.wayne.view, s.wayne.own('Repay').id, { direction: 'debit' }), /loan/);
  const problem = { account: s.wAcc, balance: -1000, date: '2027-01-21' };
  const plans = coverPlans(s.wayne.view, s.wayne.view, s.wayne.view, [problem], { today: TODAY, excludeIds: s.wayne.jointIds });
  assert.equal(plans[0].existing, null);
});

console.log('the other person');
test('sees a plain credit from you, by name, and never a “missing” tag', () => {
  const s = couple();
  s.wayne.do((l, c) => setPersonName(l, c, ' Wayne '));
  s.wayne.do(pay(s.wAcc, s.jAcc));
  s.alison.take(s.wayne);
  const t = s.alison.view.transactions.find((x) => x.description === 'To bills');
  assert.equal(t.transferId, null);
  assert.deepEqual(s.alison.info().get(t.id), { kind: 'person', person: s.wayne.person, name: 'Wayne' });
  assert.equal(s.wayne.info().size, 0);
});
test('a correction on the joint side is carried to the owner’s half at their next sync, once', () => {
  const s = couple();
  s.alison.do(pay(s.aAcc, s.jAcc));
  s.wayne.take(s.alison);
  s.wayne.do((l) => updateTransaction(l, s.wayne.shared('To bills').id, { amount: 14937 }));
  assert.equal(s.wayne.personal.transactions.length, 0);
  const second = new Device(s.alison.personal, s.alison.joint); // her other device works out exactly the same
  assert.equal(s.alison.take(s.wayne).updated, 1);
  second.take(s.wayne);
  assert.equal(fingerprint(second.personal), fingerprint(s.alison.personal));
  assert.equal(s.alison.own('To bills').amount, 14937);
  assert.deepEqual(s.alison.info().get(s.alison.own('To bills').id), { kind: 'updated', amount: 15000, date: '2027-01-05' });
  assert.equal(s.alison.take(s.wayne).updated, 0);
  s.alison.do((l) => updateTransaction(l, s.alison.own('To bills').id, { description: 'Bills money' }));
  assert.equal(s.alison.info().size, 0, 'the note goes once she has edited it');
});
test('a new wording on the joint side carries; a new amount leaves your own wording alone', () => {
  const s = couple();
  s.alison.do(pay(s.aAcc, s.jAcc));
  s.alison.personal = { ...s.alison.personal, transactions: s.alison.personal.transactions.map((t) => ({ ...t, description: 'My words' })) };
  s.wayne.take(s.alison);
  const id = s.wayne.joint.transactions[0].id;
  s.wayne.do((l) => updateTransaction(l, id, { amount: 1 }));
  s.alison.take(s.wayne);
  assert.equal(s.alison.personal.transactions[0].description, 'My words');
  s.wayne.take(s.alison);
  s.wayne.do((l) => updateTransaction(l, id, { description: 'New words' }));
  s.alison.take(s.wayne);
  assert.equal(s.alison.personal.transactions[0].description, 'New words');
});
test('NOT carried when the owner has ticked theirs: shown as a mismatch, two rows, and either figure can win', () => {
  for (const [follow, amount] of [['joint', 14937], ['personal', 15000]]) {
    const s = couple();
    s.alison.do(pay(s.aAcc, s.jAcc));
    s.alison.do((l) => setReconciled(l, s.alison.own('To bills').id, true));
    s.wayne.take(s.alison);
    s.wayne.do((l) => updateTransaction(l, s.wayne.shared('To bills').id, { amount: 14937 }));
    assert.equal(s.alison.take(s.wayne).updated, 0);
    assert.equal(s.alison.own('To bills').amount, 15000);
    assert.equal(s.alison.info().get(s.alison.own('To bills').id).kind, 'mismatch');
    assert.equal(s.alison.info().get(s.alison.shared('To bills').id).kind, 'mismatch');
    assert.equal(buildGridRows(s.alison.view, s.alison.view.accounts).length, 2);
    s.alison.do((l) => matchHalves(l, s.alison.own('To bills').link.id, follow));
    assert.equal(s.alison.own('To bills').amount, amount);
    assert.equal(s.alison.shared('To bills').amount, amount);
    assert.equal(s.alison.own('To bills').reconciled, follow === 'personal');
    assert.equal(s.alison.info().size, 0);
    assert.equal(s.alison.take(s.alison).updated, 0);
  }
});
test('an older version editing one half is a mismatch, never put right silently', () => {
  const s = couple();
  s.wayne.do(pay(s.wAcc, s.jAcc));
  s.wayne.personal = updateTransaction(s.wayne.personal, s.wayne.own('To bills').id, { amount: 16000 });
  assert.equal(s.wayne.take(s.wayne).updated, 0);
  assert.equal(s.wayne.info().get(s.wayne.own('To bills').id).kind, 'mismatch');
});
test('your own edit arriving before its joint half is not undone by the old joint figure', () => {
  const s = couple();
  s.wayne.do(pay(s.wAcc, s.jAcc));
  const oldJoint = s.wayne.joint;
  s.wayne.do((l) => updateTransaction(l, s.wayne.own('To bills').id, { amount: 20000 }));
  const phone = new Device(s.wayne.personal, oldJoint);
  assert.equal(phone.take({ joint: oldJoint }).updated, 0);
  assert.equal(phone.own('To bills').amount, 20000);
  assert.equal(phone.info(false).size, 0);
  phone.take(s.wayne);
  assert.equal(phone.info().size, 0);
});

console.log('deleting, and halves gone missing');
test('deleting a pair deletes both; it does not come back', () => {
  const s = couple();
  s.wayne.do(pay(s.wAcc, s.jAcc));
  s.wayne.do((l) => deleteTransaction(l, s.wayne.own('To bills').id));
  assert.equal(s.wayne.personal.transactions.length + s.wayne.joint.transactions.length, 0);
});
test('deleting only one half leaves the other as it should be', () => {
  let s = couple();
  s.wayne.do(pay(s.wAcc, s.jAcc));
  s.wayne.do((l) => deleteHalf(l, s.wayne.shared('To bills').id));
  assert.equal(s.wayne.joint.transactions.length, 0);
  assert.equal(s.wayne.own('To bills').link, undefined, 'yours is a plain entry again');
  assert.equal(s.wayne.info().size, 0);
  s = couple();
  s.wayne.do(pay(s.wAcc, s.jAcc));
  s.wayne.do((l) => deleteHalf(l, s.wayne.own('To bills').id));
  assert.equal(s.wayne.personal.transactions.length, 0);
  assert.equal(s.wayne.shared('To bills').link.solo, true);
  assert.equal(s.wayne.take(s.wayne).added, 0);
});
test('the other person deleting your joint half: tagged once the joint file has synced, and put back on request', () => {
  const s = couple();
  s.alison.do(pay(s.aAcc, s.jAcc));
  s.wayne.take(s.alison);
  s.wayne.do((l) => deleteTransaction(l, s.wayne.shared('To bills').id));
  s.alison.take(s.wayne);
  const id = s.alison.own('To bills').id;
  assert.equal(s.alison.info(false).size, 0);
  assert.equal(s.alison.info().get(id).kind, 'missing');
  s.alison.do((l, c) => addMissingHalf(l, id, c));
  assert.equal(s.alison.info().size, 0);
  assert.equal(s.alison.shared('To bills').id, otherHalfId(id));
  assert.equal(s.alison.shared('To bills').link.person, s.alison.person);
});

console.log('recurring contributions live in the joint file');
test('both people project it on the joint account; only its owner projects their own side', () => {
  const s = couple();
  s.alison.do((l) => addRecurring(l, monthly({ accountId: s.aAcc.id, toAccountId: s.jAcc.id })).ledger);
  s.wayne.take(s.alison);
  assert.equal(recurringItems(s.alison.personal).length, 0);
  const [item] = recurringItems(s.alison.joint);
  assert.equal(item.kind, 'in');
  assert.equal(item.accountId, s.jAcc.id);
  assert.equal(item.toAccountId, null);
  assert.equal(recurringItems(s.alison.view)[0].kind, 'transfer');
  const her = projected(s.alison.view);
  const his = projected(s.wayne.view);
  assert.deepEqual(her.map((t) => t.accountId).sort(), [s.aAcc.id, s.aAcc.id, s.jAcc.id, s.jAcc.id].sort());
  assert.deepEqual(his.map((t) => t.accountId), [s.jAcc.id, s.jAcc.id]);
  const end = (d, acc) => balanceAsOf(withProjections(d.view, '2027-02-28', HOLS), acc, '2027-02-28');
  assert.equal(end(s.alison, s.jAcc), end(s.wayne, s.jAcc));
});
test('changing it, or one month of it, from either side changes it for both', () => {
  const s = couple();
  s.alison.do((l) => addRecurring(l, monthly({ accountId: s.aAcc.id, toAccountId: s.jAcc.id })).ledger);
  s.wayne.take(s.alison);
  const { id } = recurringItems(s.wayne.joint)[0];
  s.wayne.do((l) => updateRecurring(l, id, { amount: 51000 }));
  s.wayne.do((l) => setOccurrence(l, id, '2027-02', { amount: 52000 }));
  s.alison.take(s.wayne);
  assert.deepEqual(projected(s.alison.view).filter((t) => t.accountId === s.aAcc.id).map((t) => t.amount), [51000, 52000]);
  assert.equal(recurringItems(s.alison.joint)[0].link.person, s.alison.person);
  s.alison.do((l) => updateRecurring(l, id, { amount: 53000 }));
  assert.equal(recurringItems(s.alison.joint)[0].amount, 53000);
});
test('confirmed by its owner: both halves', () => {
  const s = couple();
  s.alison.do((l) => addRecurring(l, monthly({ accountId: s.aAcc.id, toAccountId: s.jAcc.id })).ledger);
  const { id } = recurringItems(s.alison.joint)[0];
  s.alison.do((l) => confirmOccurrence(l, id, '2027-01', { date: '2027-01-05', amount: 50000 }));
  assert.equal(s.alison.joint.transactions[0].id, `sched:${id}:2027-01`, 'the id an older version would give it');
  assert.equal(s.alison.personal.transactions.length, 1);
  assert.equal(s.alison.info().size, 0);
  assert.equal(projected(s.alison.view, '2027-01-31').length, 0);
  assert.equal(s.alison.take(s.alison).added, 0);
});
test('confirmed by the other person: the owner’s device adds their half at its next sync, with a note', () => {
  const s = couple();
  s.alison.do((l) => addRecurring(l, monthly({ accountId: s.aAcc.id, toAccountId: s.jAcc.id })).ledger);
  s.wayne.take(s.alison);
  const { id } = recurringItems(s.wayne.joint)[0];
  s.wayne.do((l) => confirmOccurrence(l, id, '2027-01', { date: '2027-01-06', amount: 49900 }));
  assert.equal(s.wayne.personal.transactions.length, 0);
  assert.equal(s.alison.take(s.wayne).added, 1);
  const [half] = s.alison.personal.transactions;
  assert.equal(half.amount, 49900); assert.equal(half.date, '2027-01-06'); assert.equal(half.accountId, s.aAcc.id); assert.equal(half.direction, 'debit');
  assert.equal(s.alison.info().get(half.id).kind, 'added');
  assert.equal(projected(s.alison.view, '2027-01-31').length, 0);
  // she deletes her half only: it stays deleted
  s.alison.do((l) => deleteHalf(l, half.id));
  s.alison.seen = new Set();
  assert.equal(s.alison.take(s.alison).added, 0);
});
test('deleted here on another device, with the joint file’s deletion still on its way: not added back', () => {
  const s = couple();
  s.alison.do((l) => addRecurring(l, monthly({ accountId: s.aAcc.id, toAccountId: s.jAcc.id })).ledger);
  s.alison.do((l) => confirmOccurrence(l, recurringItems(s.alison.joint)[0].id, '2027-01', { date: '2027-01-05', amount: 50000 }));
  s.alison.personal = { ...s.alison.personal, transactions: [] };
  assert.equal(s.alison.take(s.alison).added, 0);
});
test('both confirming the same month before syncing: one record, no clash', () => {
  const s = couple();
  s.alison.do((l) => addRecurring(l, monthly({ accountId: s.aAcc.id, toAccountId: s.jAcc.id })).ledger);
  s.wayne.take(s.alison);
  const base = s.alison.joint;
  const { id } = recurringItems(base)[0];
  for (const d of [s.alison, s.wayne]) d.do((l) => confirmOccurrence(l, id, '2027-01', { date: '2027-01-05', amount: 50000 }));
  const { merged, groups } = prepareMerge({ base, local: s.wayne.joint, remote: s.alison.joint });
  assert.equal(groups.length, 0);
  assert.equal(merged.transactions.length, 1);
});
test('the owner’s other device filling in the half meanwhile isn’t a clash either', () => {
  const s = couple();
  s.alison.do((l) => addRecurring(l, monthly({ accountId: s.aAcc.id, toAccountId: s.jAcc.id })).ledger);
  const base = s.alison.personal;
  const other = new Device(base, s.alison.joint);
  s.alison.do((l) => confirmOccurrence(l, recurringItems(s.alison.joint)[0].id, '2027-01', { date: '2027-01-05', amount: 50000 }));
  other.take(s.alison);
  assert.equal(other.personal.transactions.length, 1);
  const { merged, groups } = prepareMerge({ base, local: other.personal, remote: s.alison.personal });
  assert.equal(groups.length, 0);
  assert.equal(merged.transactions.length, 1);
});
test('a month confirmed by an older version is tagged, and its other half added on request', () => {
  const s = couple();
  s.wayne.do((l) => addRecurring(l, monthly({ accountId: s.wAcc.id, toAccountId: s.jAcc.id })).ledger);
  const { id } = recurringItems(s.wayne.joint)[0];
  s.wayne.joint = confirmOccurrence(s.wayne.joint, id, '2027-01', { date: '2027-01-12', amount: 50000 });
  assert.equal(s.wayne.take(s.wayne).added, 0);
  const t = s.wayne.joint.transactions[0];
  assert.equal(s.wayne.info().get(t.id).kind, 'missing-own');
  s.wayne.do((l, c) => addMissingHalf(l, t.id, c));
  assert.equal(s.wayne.info().size, 0);
  assert.equal(s.wayne.personal.transactions[0].accountId, s.wAcc.id);
});
test('changing it back to a transfer between your own accounts brings it home', () => {
  const s = couple();
  const two = addAccount(s.wayne.personal, { name: 'Savings', type: 'savings', institution: 'other', openingBalance: 0, openingDate: '2026-10-01' });
  s.wayne.personal = two.ledger;
  s.wayne.do((l) => addRecurring(l, monthly({ accountId: s.wAcc.id, toAccountId: s.jAcc.id })).ledger);
  const { id } = recurringItems(s.wayne.joint)[0];
  s.wayne.do((l) => updateRecurring(l, id, { toAccountId: two.account.id }));
  assert.equal(recurringItems(s.wayne.joint).length, 0);
  assert.equal(recurringItems(s.wayne.personal)[0].link, undefined);
});
test('envelopes on your side stay yours: nobody else’s form trips over them', () => {
  const s = couple();
  s.wayne.personal = updateAccount(s.wayne.personal, s.wAcc.id, { envelopes: { enabled: true, list: [{ id: 'e1', name: 'Bills', openingBalance: 0, hidden: false }] } });
  s.wayne.do((l) => addRecurring(l, monthly({ accountId: s.wAcc.id, toAccountId: s.jAcc.id, envelopeSplits: [{ envelopeId: 'e1', amount: 50000 }] })).ledger);
  s.alison.take(s.wayne);
  const { id } = recurringItems(s.alison.joint)[0];
  s.alison.do((l) => updateRecurring(l, id, { day: 6 }));
  s.alison.do((l) => confirmOccurrence(l, id, '2027-01', { date: '2027-01-05', amount: 40000 }));
  s.wayne.take(s.alison);
  assert.deepEqual(s.wayne.personal.transactions[0].envelopeSplits, [{ envelopeId: 'e1', amount: 40000 }]);
});

console.log('“Link these”');
const plain = (acc, o) => (l) => addTransaction(l, { accountId: acc.id, date: '2026-11-03', amount: 15000, direction: 'debit', description: 'To bills', ...o });
test('offers pairs within £5 and 7 days, closest first, each entry once; joint bills only to the penny', () => {
  const s = couple();
  s.alison.do(plain(s.aAcc, {}));
  s.alison.do(plain(s.aAcc, { date: '2026-12-03' }));
  s.alison.do(plain(s.aAcc, { date: '2027-01-03', amount: 15600 }));
  s.alison.do(plain(s.aAcc, { direction: 'credit', amount: 2001, description: 'Refund' }));
  s.alison.do(plain(s.jAcc, { direction: 'credit', amount: 14937, date: '2026-11-10' }));
  s.alison.do(plain(s.jAcc, { direction: 'credit', amount: 15000, date: '2026-12-04' }));
  s.alison.do(plain(s.jAcc, { direction: 'credit', amount: 15000, date: '2027-01-03' })); // £6 out
  s.alison.do(plain(s.jAcc, { direction: 'credit', amount: 15000, date: '2026-10-20' })); // 14 days out
  s.alison.do(plain(s.jAcc, { direction: 'debit', amount: 2000, description: 'Milk' }));
  const c = linkCandidates(s.alison.view, s.alison.ctx);
  assert.deepEqual(c.map(({ p, j }) => [p.date, j.date]), [['2026-11-03', '2026-11-10'], ['2026-12-03', '2026-12-04']]);
});
test('card spending is never offered, and a pair said no to stays away', () => {
  const s = couple();
  s.wayne.do((l) => addAccount(l, { name: 'Card', type: 'credit', institution: 'other', openingBalance: 0, openingDate: '2026-10-01' }).ledger);
  const card = s.wayne.personal.accounts.at(-1);
  s.wayne.do(plain(card, { amount: 3996, date: '2026-11-02', description: 'Petrol' }));
  s.wayne.do(plain(s.jAcc, { direction: 'credit', amount: 4100, date: '2026-11-05', description: 'From Ali' }));
  assert.equal(linkCandidates(s.wayne.view, s.wayne.ctx).length, 0);
  s.wayne.do(plain(s.wAcc, { amount: 4100, date: '2026-11-05' }));
  const [{ p, j }] = linkCandidates(s.wayne.view, s.wayne.ctx);
  assert.equal(linkCandidates(s.wayne.view, { ...s.wayne.ctx, skip: new Set([`${p.id}|${j.id}`]) }).length, 0);
});
test('a yearly payment that once went through the joint account isn’t offered for sharing; a declined item isn’t either', () => {
  for (const [everyMonths, offered] of [[12, 0], [1, 1]]) {
    const s = couple();
    s.wayne.do((l) => addRecurring(l, monthly({ kind: 'out', accountId: s.wAcc.id, startDate: '2026-12-01', everyMonths, description: 'Birthday' })).ledger);
    const { id } = recurringItems(s.wayne.personal)[0];
    s.wayne.do((l) => confirmOccurrence(l, id, '2026-12', { date: '2026-12-05', amount: 50000 }));
    s.wayne.do(plain(s.jAcc, { direction: 'credit', amount: 50000, date: '2026-12-05' }));
    const [{ p, j }] = linkCandidates(s.wayne.view, s.wayne.ctx);
    s.wayne.do((l, c) => linkEntries(l, p.id, j.id, 'joint', c));
    assert.equal(itemCandidates(s.wayne.view, s.wayne.ctx).length, offered);
    assert.equal(itemCandidates(s.wayne.view, { ...s.wayne.ctx, skip: new Set([id]) }).length, 0);
  }
});
test('linking: both take the chosen figure and keep their own words', () => {
  const s = couple();
  s.alison.do(plain(s.aAcc, {}));
  s.alison.do(plain(s.jAcc, { direction: 'credit', amount: 14937, date: '2026-11-05', description: 'From Alison' }));
  const [{ p, j }] = linkCandidates(s.alison.view, s.alison.ctx);
  s.alison.do((l, c) => linkEntries(l, p.id, j.id, 'joint', c));
  assert.equal(s.alison.own('To bills').amount, 14937);
  assert.equal(s.alison.own('To bills').date, '2026-11-05');
  assert.ok(inStep(s.alison.own('To bills'), s.alison.shared('From Alison')));
  assert.equal(s.alison.info().size, 0);
  assert.equal(linkCandidates(s.alison.view, s.alison.ctx).length, 0);
});
test('moving your recurring item across keeps its confirmed months', () => {
  const s = couple();
  s.wayne.do((l) => addRecurring(l, monthly({ kind: 'out', accountId: s.wAcc.id, startDate: '2026-12-01', description: 'To bills account' })).ledger);
  const { id } = recurringItems(s.wayne.personal)[0];
  s.wayne.do((l) => confirmOccurrence(l, id, '2026-12', { date: '2026-12-05', amount: 50000 }));
  s.wayne.do(plain(s.jAcc, { direction: 'credit', amount: 50000, date: '2026-12-05', description: 'From Wayne' }));
  const [c] = itemCandidates(s.wayne.view, s.wayne.ctx);
  assert.equal(c.item.id, id); assert.equal(c.jointAccountId, s.jAcc.id); assert.equal(c.matches.length, 0);
  s.wayne.do((l, x) => shareItem(l, id, { jointAccountId: c.jointAccountId }, x));
  assert.equal(recurringItems(s.wayne.personal).length, 0);
  assert.equal(recurringItems(s.wayne.joint)[0].id, id);
  assert.deepEqual([...new Set(projected(s.wayne.view).map((t) => t.scheduledPeriod))], ['2027-01', '2027-02']);
});
test('joining a joint item already there: one item left, and a half-confirmed month is completed', () => {
  const s = couple();
  s.alison.do((l) => addRecurring(l, monthly({ kind: 'out', accountId: s.aAcc.id, amount: 15000, description: 'To bills' })).ledger);
  s.alison.do((l) => addRecurring(l, monthly({ kind: 'in', accountId: s.jAcc.id, amount: 14937, day: 6, description: 'From Alison' })).ledger);
  const kept = recurringItems(s.alison.joint)[0].id;
  s.alison.do((l) => confirmOccurrence(l, kept, '2027-01', { date: '2027-01-06', amount: 14937 }));
  const [c] = itemCandidates(s.alison.view, s.alison.ctx);
  assert.deepEqual(c.matches.map((m) => m.id), [kept]);
  s.alison.do((l, x) => shareItem(l, c.item.id, { jointItemId: kept, jointAccountId: c.jointAccountId }, x));
  assert.equal(recurringItems(s.alison.personal).length, 0);
  assert.equal(s.alison.personal.transactions.length, 1);
  assert.equal(s.alison.personal.transactions[0].amount, 14937);
  assert.equal(s.alison.info().size, 0);
  assert.deepEqual(projected(s.alison.view).map((t) => [t.scheduledPeriod, t.amount]), [['2027-02', 14937], ['2027-02', 14937]]);
});

console.log('a second joint account, and where the group sits');
test('transfers, contributions and link-these go by the account named, not the first one', () => {
  const s = couple({ second: true });
  s.wayne.do(pay(s.wAcc, s.savings, { description: 'Save' }));
  s.wayne.do(pay(s.jAcc, s.savings, { description: 'Between' }));
  s.wayne.do((l) => addRecurring(l, monthly({ accountId: s.wAcc.id, toAccountId: s.savings.id })).ledger);
  assert.equal(s.wayne.own('Save').link.accountId, s.savings.id);
  assert.equal(s.wayne.joint.transfers.length, 1);
  assert.equal(s.wayne.own('Between'), undefined);
  assert.equal(recurringItems(s.wayne.joint)[0].accountId, s.savings.id);
  s.wayne.do(plain(s.wAcc, { description: 'Typed', amount: 777 }));
  s.wayne.do(plain(s.savings, { direction: 'credit', amount: 777 }));
  assert.equal(linkCandidates(s.wayne.view, s.wayne.ctx)[0].j.accountId, s.savings.id);
  s.alison.take(s.wayne);
  assert.equal(s.alison.view.accounts.length, 3);
  s.wayne.do((l, c) => setPersonName(l, c, 'Wayne'));
  assert.ok(s.wayne.joint.accounts.every((a) => a.people[s.wayne.person] === 'Wayne'));
});
test('the joint accounts move as a group; your own order is only changed by moving your own', () => {
  const J = new Set(['j1', 'j2']);
  let own = ['a', 'b', 'c'];
  let after = null;
  const shown = () => combineLedgers({ ...emptyLedger(), accounts: own.map((id) => ({ id })) }, { ...emptyJointLedger(), accounts: [{ id: 'j1' }, { id: 'j2' }] }, { after }).accounts;
  const move = (id, d) => { const r = moveInDisplay(shown(), J, id, d); own = r.order ?? own; after = r.after; return shown().map((a) => a.id).join(' '); };
  assert.equal(shown().map((a) => a.id).join(' '), 'j1 j2 a b c');
  assert.equal(move('j1', -1), 'j1 j2 a b c');
  assert.equal(move('j2', 1), 'a j1 j2 b c');
  assert.equal(move('j1', 1), 'a b j1 j2 c');
  assert.equal(move('b', -1), 'b a j1 j2 c');
  assert.equal(move('c', -1), 'b a c j1 j2');
  assert.equal(move('c', 1), 'b a j1 j2 c');
  assert.equal(move('c', 1), 'b a j1 j2 c');
  after = 'gone';
  assert.equal(shown().map((a) => a.id).join(' '), 'j1 j2 b a c');
});

console.log('through the real sync engines');
test('two people, one joint file: pay in, correct it, carry it back', async () => {
  const drive = createFakeDrive();
  const s = couple();
  async function hook(dev, own) {
    const mine = own ? createFakeStore(dev.personal) : null;
    const shared = createFakeStore(dev.joint);
    const j = createSyncEngine({ auth: createFakeAuth(), drive, store: shared, folderName: JOINT_FOLDER_NAME, fileName: JOINT_FILE_NAME });
    await j.init(); await j.connect();
    return async () => { shared.setLocal(dev.joint); const r = await j.sync(); dev.take({ joint: shared.getLocal() }); return r.status; };
  }
  const sw = await hook(s.wayne);
  const sa = await hook(s.alison);
  s.alison.do(pay(s.aAcc, s.jAcc));
  await sa(); await sw();
  s.wayne.do((l) => updateTransaction(l, s.wayne.shared('To bills').id, { amount: 14937 }));
  await sw(); await sa();
  assert.equal(s.alison.own('To bills').amount, 14937);
  assert.equal(fingerprint(s.alison.joint), fingerprint(s.wayne.joint));
  assert.equal(await sa(), 'unchanged');
});

for (const [name, fn] of queue) {
  try {
    await fn();
    passed++;
    console.log(`  ok - ${name}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL - ${name}`);
    console.log(`    ${err.stack}`);
  }
}
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
