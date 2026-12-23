// Run with: node src/lib/__tests__/receipts-tests.mjs
// v0.15.31 receipts in each person's own Drive (claude/receipts-sync-design.md).
import assert from 'node:assert/strict';
import { emptyLedger, addAccount, addTransaction, updateTransaction, updateAccount, deleteTransaction } from '../ops.js';
import { setExpense, setClaimStatus, cleanupMessage, isExpense } from '../expenses.js';
import { createPhotoLibrary, memoryPhotoBackend, PDF_TYPE } from '../photos.js';
import { liveRefs, isGone, mergeReceipts, addRefs, removeRefs, droppedDriveIds, receiptsFor } from '../receipts.js';
import { syncReceipts, fetchReceipt, personKey, driveFileName } from '../receipts-sync.js';
import { prepareMerge, applyResolutions, EMPTY_BASE } from '../sync-core.js';
import { buildExport, parseImport } from '../transfer-file.js';
import { createSyncEngine } from '../sync-engine.js';
import { createFakeDrive, createFakeAuth, createFakeStore } from './fake-drive.mjs';

let passed = 0, failed = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);
const ME = 'p-me';
const jpg = (text) => new Blob([text], { type: 'image/jpeg' });
const tx = (l, id) => l.transactions.find((t) => t.id === id);

function setup() {
  let r = addAccount(emptyLedger(), { name: 'MBNA', type: 'credit', institution: 'mbna', openingBalance: 0, openingDate: '2026-10-01' });
  let l = updateAccount(r.ledger, r.account.id, { expenseClaims: true });
  l = addTransaction(l, { accountId: r.account.id, date: '2026-10-13', amount: 2350, direction: 'debit', description: 'Fuel' });
  l = addTransaction(l, { accountId: r.account.id, date: '2026-10-12', amount: 18900, direction: 'debit', description: 'Premier Inn' });
  const [fuel, hotel] = l.transactions.map((t) => t.id);
  l = setExpense(l, fuel, { details: 'Trip' });
  return { ledger: l, fuel, hotel };
}
const ref = (id, extra = {}) => ({ id, type: 'image/jpeg', size: 5, addedAt: `2026-10-20T10:00:0${id.slice(-1)}Z`, driveIds: { [ME]: `d-${id}` }, ...extra });

/** One device: its ledger, its photo library, its bin queue; one shared Drive. */
function device(drive, ledger) {
  const d = { ledger, library: createPhotoLibrary(memoryPhotoBackend()), record: { trash: [] } };
  d.run = (me = ME) => syncReceipts({
    drive, token: 't', me, library: d.library, record: d.record, ledger: () => d.ledger,
    saveRefs: async (refs) => { d.ledger = addRefs(d.ledger, refs); },
  });
  d.commit = (next) => { d.record.trash.push(...droppedDriveIds(d.ledger, next, ME)); d.ledger = next; };
  return d;
}

console.log('references and merging');

test('two devices add a receipt to the same claim at once: both kept, no clash', () => {
  const s = setup();
  const local = addRefs(s.ledger, [{ entryId: s.fuel, ref: ref('r1') }]);
  const remote = addRefs(s.ledger, [{ entryId: s.fuel, ref: ref('r2') }]);
  const a = prepareMerge({ base: s.ledger, local, remote });
  const b = prepareMerge({ base: s.ledger, local: remote, remote: local });
  assert.equal(a.groups.length, 0);
  assert.deepEqual(liveRefs(tx(a.merged, s.fuel)).map((r) => r.id), ['r1', 'r2']);
  assert.deepEqual(tx(a.merged, s.fuel), tx(b.merged, s.fuel)); // both devices end up the same
});

test('a receipt uploaded here while the entry is edited there: both kept, no clash', () => {
  const s = setup();
  const local = addRefs(s.ledger, [{ entryId: s.fuel, ref: ref('r1') }]);
  const remote = setClaimStatus(updateTransaction(s.ledger, s.fuel, { description: 'Shell' }), [s.fuel], 'submitted');
  for (const [l, r] of [[local, remote], [remote, local]]) {
    const { merged, groups } = prepareMerge({ base: s.ledger, local: l, remote: r });
    assert.equal(groups.length, 0);
    const t = tx(merged, s.fuel);
    assert.deepEqual([t.description, t.expense.status, liveRefs(t).length], ['Shell', 'submitted', 1]);
  }
});

test('a real clash still asks, and either answer keeps both sides’ receipts', () => {
  const s = setup();
  const local = updateTransaction(addRefs(s.ledger, [{ entryId: s.fuel, ref: ref('r1') }]), s.fuel, { description: 'A' });
  const remote = updateTransaction(addRefs(s.ledger, [{ entryId: s.fuel, ref: ref('r2') }]), s.fuel, { description: 'B' });
  const { merged, groups } = prepareMerge({ base: s.ledger, local, remote });
  assert.equal(groups.length, 1);
  for (const side of ['local', 'remote']) {
    const out = applyResolutions(merged, groups, { [groups[0].key]: side });
    assert.deepEqual([tx(out, s.fuel).description, liveRefs(tx(out, s.fuel)).length], [side === 'local' ? 'A' : 'B', 2]);
  }
});

test('removed on one device, still there on the other: the removal wins, and stays won', () => {
  const s = setup();
  const base = addRefs(s.ledger, [{ entryId: s.fuel, ref: ref('r1') }]);
  const local = removeRefs(base, [s.fuel], ['r1']);
  const remote = addRefs(base, [{ entryId: s.fuel, ref: ref('r2') }]);
  const { merged, groups } = prepareMerge({ base, local, remote });
  assert.equal(groups.length, 0);
  assert.deepEqual(liveRefs(tx(merged, s.fuel)).map((r) => r.id), ['r2']);
  assert.equal(isGone(tx(merged, s.fuel), 'r1'), true);
  const again = addRefs(merged, [{ entryId: s.fuel, ref: ref('r1') }]);
  assert.deepEqual(liveRefs(tx(again, s.fuel)).map((r) => r.id), ['r2']);
});

test('entry deleted there while a receipt was uploaded here: the deletion stands, no clash', () => {
  const s = setup();
  const local = addRefs(s.ledger, [{ entryId: s.fuel, ref: ref('r1') }]);
  const remote = deleteTransaction(s.ledger, s.fuel);
  for (const [l, r] of [[local, remote], [remote, local]]) {
    const { merged, groups } = prepareMerge({ base: s.ledger, local: l, remote: r });
    assert.equal(groups.length, 0);
    assert.equal(tx(merged, s.fuel), undefined);
  }
  const edited = updateTransaction(local, s.fuel, { description: 'Edited' });
  assert.equal(prepareMerge({ base: s.ledger, local: edited, remote }).groups.length, 1); // a real edit still asks
});

test('joining a file for the first time: a claim that differs only in receipts isn’t a clash', () => {
  const s = setup();
  const remote = addRefs(s.ledger, [{ entryId: s.fuel, ref: ref('r1') }]);
  const { merged, groups } = prepareMerge({ base: EMPTY_BASE, local: s.ledger, remote });
  assert.equal(groups.length, 0);
  assert.equal(liveRefs(tx(merged, s.fuel)).length, 1);
});

test('two people’s Drive ids for one receipt are combined', () => {
  const m = mergeReceipts([ref('r1')], [ref('r1', { driveIds: { 'p-other': 'x' } })]);
  assert.deepEqual(m[0].driveIds, { [ME]: 'd-r1', 'p-other': 'x' });
});

test('an older version editing the claim (it rebuilds `expense`) keeps the references', () => {
  const s = setup();
  let l = addRefs(s.ledger, [{ entryId: s.fuel, ref: ref('r1') }]);
  // v0.15.30's setExpense: { ...t, expense: <known fields only> }
  l = { ...l, transactions: l.transactions.map((t) => (t.id === s.fuel ? { ...t, expense: { amount: 100, details: 'x', status: 'toClaim', submittedAt: null, paidAt: null } } : t)) };
  l = parseImport(JSON.stringify(buildExport(updateTransaction(l, s.fuel, { description: 'Edited' }), 'x'))).ledger;
  assert.equal(liveRefs(tx(l, s.fuel)).length, 1);
});

test('unmarking a claim takes its receipts off; changing it doesn’t', () => {
  const s = setup();
  let l = addRefs(s.ledger, [{ entryId: s.fuel, ref: ref('r1') }]);
  l = setExpense(l, s.fuel, { details: 'new' });
  assert.equal(liveRefs(tx(l, s.fuel)).length, 1);
  const off = setExpense(l, s.fuel, null);
  assert.equal(isExpense(tx(off, s.fuel)), false);
  assert.deepEqual(droppedDriveIds(l, off, ME), ['d-r1']);
  assert.equal(liveRefs(tx(setExpense(off, s.fuel, {}), s.fuel)).length, 0); // marked again: starts empty
});

console.log('uploading');

test('a receipt is uploaded once as an ordinary file, then listed on the claim', async () => {
  const s = setup();
  const drive = createFakeDrive();
  const d = device(drive, s.ledger);
  const m = await d.library.add(s.fuel, new Blob(['%PDF'], { type: PDF_TYPE }), undefined, 'Shell.pdf');
  assert.equal((await d.run()).uploaded, 1);
  assert.equal((await d.run()).uploaded, 0);
  const [f] = drive.receipts();
  assert.equal(drive.receipts().length, 1);
  assert.equal(await f.blob.text(), '%PDF');
  assert.match(f.name, /^2026-10-13-Fuel-[0-9a-f]{12}\.pdf$/);
  const folder = drive.items.get(f.parent);
  assert.deepEqual([folder.name, drive.items.get(folder.parent).name], ['Receipts', 'Finance']);
  const [r] = liveRefs(tx(d.ledger, s.fuel));
  assert.deepEqual([r.id, r.name, r.type, r.size, r.driveIds], [m.id, 'Shell.pdf', PDF_TYPE, 4, { [ME]: f.id }]);
});

test('receipts from before this version are uploaded once each, whichever device has them', async () => {
  const s = setup();
  const drive = createFakeDrive();
  const phone = device(drive, s.ledger);
  const desk = device(drive, s.ledger);
  await phone.library.add(s.fuel, jpg('one'));
  await desk.library.add(s.fuel, jpg('two'));
  await phone.run(); await desk.run();
  const { merged, groups } = prepareMerge({ base: s.ledger, local: phone.ledger, remote: desk.ledger });
  assert.equal(groups.length, 0);
  phone.ledger = merged; desk.ledger = merged;
  await phone.run(); await desk.run();
  assert.equal(drive.receipts().length, 2);
  assert.equal(liveRefs(tx(merged, s.fuel)).length, 2);
});

test('offline: nothing lost, reported, uploaded next time; one failure doesn’t stop the rest', async () => {
  const s = setup();
  const drive = createFakeDrive();
  const d = device(drive, s.ledger);
  await d.library.add(s.fuel, jpg('one'), '2026-10-20T10:00:00Z');
  await d.library.add(s.fuel, jpg('two'), '2026-10-20T10:00:01Z');
  drive.hooks.failNext = new Error('No connection');
  const r = await d.run();
  assert.deepEqual([r.uploaded, r.waiting, r.error], [1, 1, 'No connection']);
  assert.deepEqual([(await d.run()).uploaded, drive.receipts().length], [1, 2]);
});

test('uploaded but the reply was lost: the retry finds the file, even if the entry was renamed', async () => {
  const s = setup();
  const drive = createFakeDrive();
  const d = device(drive, s.ledger);
  await d.library.add(s.fuel, jpg('one'));
  drive.hooks.loseReply = true;
  assert.equal((await d.run()).waiting, 1);
  d.ledger = updateTransaction(d.ledger, s.fuel, { description: 'Shell', date: '2026-10-15' });
  await d.run();
  assert.equal(drive.receipts().length, 1);
  assert.equal(liveRefs(tx(d.ledger, s.fuel))[0].driveIds[ME], drive.receipts()[0].id);
});

test('restoring a backup from before the reference: it’s put back without another upload', async () => {
  const s = setup();
  const drive = createFakeDrive();
  const d = device(drive, s.ledger);
  await d.library.add(s.fuel, jpg('one'));
  await d.run();
  d.ledger = s.ledger;
  await d.run();
  assert.deepEqual([liveRefs(tx(d.ledger, s.fuel)).length, drive.receipts().length], [1, 1]);
});

test('an expired sign-in is passed up, and what had been uploaded is still listed', async () => {
  const s = setup();
  const drive = createFakeDrive();
  const d = device(drive, s.ledger);
  await d.library.add(s.fuel, jpg('one'), '2026-10-20T10:00:00Z');
  await d.library.add(s.fuel, jpg('two'), '2026-10-20T10:00:01Z');
  const real = drive.createBlobFile;
  let n = 0;
  drive.createBlobFile = function (...a) { if (n++) { const e = new Error('401'); e.auth = true; throw e; } return real.apply(this, a); };
  await assert.rejects(d.run(), (e) => e.auth === true);
  assert.equal(liveRefs(tx(d.ledger, s.fuel)).length, 1);
});

test('a different Google account gets its own copies', async () => {
  const s = setup();
  const drive = createFakeDrive();
  const d = device(drive, s.ledger);
  await d.library.add(s.fuel, jpg('one'));
  await d.run();
  await d.run('p-two');
  assert.deepEqual(Object.keys(liveRefs(tx(d.ledger, s.fuel))[0].driveIds).sort(), [ME, 'p-two']);
});

test('the person key: same for one address on any device, and never the address itself', async () => {
  const k = await personKey('Wayne@Example.com ');
  assert.equal(k, await personKey('wayne@example.com'));
  assert.notEqual(k, await personKey('alison@example.com'));
  assert.match(k, /^p-[0-9a-f]{16}$/);
  assert.equal(await personKey(null), null);
});

console.log('opening on another device');

test('another device sees it straight away, and downloads it once, when opened', async () => {
  const s = setup();
  const drive = createFakeDrive();
  const phone = device(drive, s.ledger);
  const m = await phone.library.add(s.fuel, jpg('picture'));
  await phone.run();
  const desk = device(drive, phone.ledger);
  await desk.run();
  assert.equal(drive.calls.includes('downloadBlob'), false);
  const t = tx(desk.ledger, s.fuel);
  assert.deepEqual(receiptsFor(t, await desk.library.list(), ME).map((r) => [r.id, r.local, r.inDrive]), [[m.id, false, true]]);
  const get = () => fetchReceipt({ drive, token: 't', library: desk.library, me: ME, tx: t, id: m.id });
  assert.equal(await (await get()).text(), 'picture');
  await get();
  assert.equal(drive.calls.filter((c) => c === 'downloadBlob').length, 1);
  assert.deepEqual(receiptsFor(t, await desk.library.list(), ME).map((r) => [r.id, r.local]), [[m.id, true]]);
  await desk.run();
  assert.equal(drive.receipts().length, 1); // a fetched copy isn't uploaded again
});

test('gone from Drive: a clear message', async () => {
  const s = setup();
  const drive = createFakeDrive();
  const t = tx(addRefs(s.ledger, [{ entryId: s.fuel, ref: ref('r1') }]), s.fuel);
  await assert.rejects(fetchReceipt({ drive, token: 't', library: device(drive, s.ledger).library, me: ME, tx: t, id: 'r1' }), /no longer in your Google Drive/);
});

console.log('removing');

test('removed on one device: Drive file to the bin, and the other device’s copy goes', async () => {
  const s = setup();
  const drive = createFakeDrive();
  const phone = device(drive, s.ledger);
  const m = await phone.library.add(s.fuel, jpg('one'));
  await phone.run();
  const desk = device(drive, phone.ledger);
  await fetchReceipt({ drive, token: 't', library: desk.library, me: ME, tx: tx(desk.ledger, s.fuel), id: m.id });
  phone.commit(removeRefs(phone.ledger, [s.fuel], [m.id]));
  await phone.library.remove([m.id]);
  assert.equal((await phone.run()).binned, 1);
  assert.deepEqual([drive.receipts().length, phone.record.trash.length], [0, 0]);
  desk.ledger = phone.ledger;
  assert.equal((await desk.run()).removedHere, 1);
  assert.deepEqual([(await desk.library.list()).length, liveRefs(tx(desk.ledger, s.fuel)).length], [0, 0]);
});

test('removed while it was still uploading: not listed, and the file goes to the bin', async () => {
  const s = setup();
  const drive = createFakeDrive();
  const d = device(drive, s.ledger);
  const m = await d.library.add(s.fuel, jpg('one'));
  drive.hooks.duringBlob = () => d.library.remove([m.id]);
  await d.run();
  assert.deepEqual([liveRefs(tx(d.ledger, s.fuel)).length, drive.receipts().length], [0, 0]);
});

test('entry deleted, then brought back by a clash: its file is left alone', async () => {
  const s = setup();
  const drive = createFakeDrive();
  const d = device(drive, s.ledger);
  await d.library.add(s.fuel, jpg('one'));
  await d.run();
  const before = d.ledger;
  d.commit(deleteTransaction(d.ledger, s.fuel));
  d.ledger = before;
  assert.equal((await d.run()).binned, 0);
  assert.deepEqual([drive.receipts().length, d.record.trash.length], [1, 0]);
});

test('entry deleted elsewhere: this device’s copy goes only if it had reached Drive', async () => {
  const s = setup();
  const drive = createFakeDrive();
  const d = device(drive, s.ledger);
  await d.library.add(s.fuel, jpg('one'));
  await d.run();
  await d.library.add(s.fuel, jpg('never uploaded'));
  d.ledger = deleteTransaction(d.ledger, s.fuel);
  await d.run();
  assert.deepEqual((await d.library.list()).map((m) => m.size), [14]);
});

test('a bin that fails is tried again next time', async () => {
  const s = setup();
  const drive = createFakeDrive();
  const d = device(drive, s.ledger);
  await d.library.add(s.fuel, jpg('one'));
  await d.run();
  d.commit(setExpense(d.ledger, s.fuel, null));
  drive.hooks.failNext = new Error('No connection');
  assert.equal((await d.run()).error, 'No connection');
  assert.equal(d.record.trash.length, 1);
  assert.equal((await d.run()).binned, 1);
});

test('delete receipts of paid claims: counts ones only in Drive, paid claims only', async () => {
  const s = setup();
  const drive = createFakeDrive();
  let l = setExpense(s.ledger, s.hotel, {});
  l = addRefs(l, [{ entryId: s.fuel, ref: ref('r1', { size: 1024 * 1024 }) }, { entryId: s.hotel, ref: ref('r2') }]);
  l = setClaimStatus(l, [s.fuel], 'paid');
  const plan = await device(drive, l).library.cleanupPlan(l);
  assert.deepEqual([plan.kind, plan.count, plan.claims, plan.photoIds], ['some', 1, 1, ['r1']]);
  assert.match(cleanupMessage(plan), /^Delete 1 receipt \(1\.0 MB\) of 1 paid claim from your Google Drive and all your devices\?/);
  const after = removeRefs(l, plan.entryIds, plan.photoIds);
  assert.deepEqual([liveRefs(tx(after, s.fuel)).length, liveRefs(tx(after, s.hotel)).length, tx(after, s.fuel).expense.status], [0, 1, 'paid']);
});

test('through the real sync engine: phone → Drive → desktop, with an edit on the desktop at the same time', async () => {
  const s = setup();
  const drive = createFakeDrive();
  const make = async (initial) => {
    const store = createFakeStore(initial);
    const engine = createSyncEngine({ auth: createFakeAuth(), drive, store });
    await engine.init();
    const library = createPhotoLibrary(memoryPhotoBackend());
    const record = { trash: [] };
    const receipts = () => syncReceipts({ drive, token: 't', me: ME, library, record, ledger: store.getLocal, saveRefs: async (r) => store.setLocal(addRefs(store.getLocal(), r)) });
    return { store, engine, library, receipts };
  };
  const phone = await make(s.ledger);
  await phone.engine.connect();
  const desk = await make(emptyLedger());
  await desk.engine.connect();
  await phone.library.add(s.fuel, jpg('one'));
  await phone.receipts();
  desk.store.edit((l) => updateTransaction(l, s.fuel, { description: 'Edited at the desk' }));
  await desk.engine.sync();
  assert.equal((await phone.engine.sync()).status, 'merged');
  await desk.engine.sync();
  const t = tx(desk.store.getLocal(), s.fuel);
  assert.deepEqual([t.description, liveRefs(t).length], ['Edited at the desk', 1]);
  assert.deepEqual(t, tx(phone.store.getLocal(), s.fuel));
});

for (const [name, fn] of queue) {
  try { await fn(); passed++; console.log(`  ok - ${name}`); } catch (err) { failed++; console.log(`  FAIL - ${name}`); console.log(`    ${err.stack}`); }
}
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
