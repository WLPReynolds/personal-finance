// Run with: node src/lib/__tests__/join-tests.mjs
// v0.16.2: sharing one joint.json between two people's Drives, and the picker's answer.
import assert from 'node:assert/strict';
import { addTransaction } from '../ops.js';
import { createSyncEngine } from '../sync-engine.js';
import { emptyJointLedger, addJointAccount, isJointLedger, JOINT_FOLDER_NAME, JOINT_FILE_NAME } from '../joint.js';
import { pickerUrl, isPickerReturn, readPickerReturn, joinProblem } from '../picker.js';
import { createFakeDrive, createFakeAuth, createFakeStore } from './fake-drive.mjs';

let passed = 0;
let failed = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);

/** Two Drives. share() puts the SAME file object in the other one, in no folder, as Drive sharing does. */
async function person(drive, ledger, now) {
  const auth = createFakeAuth();
  const store = createFakeStore(ledger);
  const engine = createSyncEngine({ auth, drive, store, folderName: JOINT_FOLDER_NAME, fileName: JOINT_FILE_NAME, ...(now ? { now } : {}) });
  await engine.init();
  return { auth, store, engine, drive };
}
async function couple() {
  const wayne = await person(createFakeDrive(), addJointAccount(emptyJointLedger(), { openingBalance: 100000, openingDate: '2026-10-01' }));
  await wayne.engine.connect();
  const fileId = wayne.engine.getState().fileId;
  const file = wayne.drive.items.get(fileId);
  const alison = await person(createFakeDrive(), emptyJointLedger());
  alison.drive.items.set(fileId, file);
  return { wayne, alison, fileId, file };
}
const add = (p, description) => p.store.edit((l) => addTransaction(l, { accountId: l.accounts[0].id, date: '2027-01-02', amount: 1000, direction: 'debit', description }));
const names = (p) => p.store.getLocal().transactions.map((t) => t.description).sort();

test('joining takes the shared account, and changes go both ways', async () => {
  const { wayne, alison, fileId } = await couple();
  const r = await alison.engine.join('tok', { fileId, ownerName: 'Wayne' });
  assert.equal(r.status, 'merged');
  assert.equal(alison.store.getLocal().accounts[0].openingBalance, 100000);
  assert.deepEqual(alison.engine.getState().sharedIn, { ownerName: 'Wayne' });
  add(alison, 'Hers'); add(wayne, 'His');
  await alison.engine.sync(); await wayne.engine.sync(); await alison.engine.sync();
  assert.deepEqual(names(alison), ['Hers', 'His']);
  assert.deepEqual(names(wayne), ['Hers', 'His']);
});

test('a joined device makes no folder, file or backup in its own Drive, and says where backups are', async () => {
  const { alison, fileId } = await couple();
  await alison.engine.join('tok', { fileId, ownerName: 'Wayne' });
  add(alison, 'Hers');
  assert.equal((await alison.engine.sync()).status, 'pushed');
  assert.equal(alison.engine.getState().backupError, null);
  assert.deepEqual([...alison.drive.items.keys()], [fileId]);
  await assert.rejects(alison.engine.listBackups(), /backups are in/);
  assert.equal((await alison.engine.restoreBackup(emptyJointLedger())).status, 'blocked');
});

test('sharing stopped: a clear message, nothing created, nothing lost; shared again, it carries on', async () => {
  const { wayne, alison, fileId, file } = await couple();
  await alison.engine.join('tok', { fileId, ownerName: 'Wayne' });
  alison.drive.items.delete(fileId);
  add(alison, 'Waiting'); add(wayne, 'His'); await wayne.engine.sync();
  assert.equal((await alison.engine.sync()).status, 'error');
  assert.match(alison.engine.getState().lastError, /Ask Wayne to check it’s still shared/);
  assert.equal(alison.drive.items.size, 0);
  assert.deepEqual(names(alison), ['Waiting']);
  alison.drive.items.set(fileId, file);
  assert.equal((await alison.engine.join('tok', { fileId, ownerName: 'Wayne' })).status, 'merged');
  assert.deepEqual(names(alison), ['His', 'Waiting']);
});

test('the same file picked again keeps its history: a deletion made meanwhile stays deleted', async () => {
  const { wayne, alison, fileId } = await couple();
  add(wayne, 'Gone soon'); await wayne.engine.sync();
  await alison.engine.join('tok', { fileId, ownerName: 'Wayne' });
  wayne.store.edit((l) => ({ ...l, transactions: [] })); await wayne.engine.sync();
  await alison.engine.join('tok', { fileId, ownerName: 'Wayne' });
  assert.deepEqual(names(alison), []);
});

test('the person whose Drive it is in still gets backups', async () => {
  const { wayne } = await couple();
  add(wayne, 'His'); await wayne.engine.sync();
  assert.equal(wayne.drive.backups().length, 1);
});

const asked = { state: 'abc', at: 1000 };
const hash = (o) => ({ search: '', hash: `#${new URLSearchParams(o)}` });
test('the picker’s address asks for the full-page picker and nothing more than drive.file', () => {
  const u = new URL(pickerUrl({ clientId: 'c', scope: 'https://www.googleapis.com/auth/drive.file', redirectUri: 'https://x.test/', state: 's', loginHint: 'a@b.c' }));
  const p = Object.fromEntries(u.searchParams);
  assert.deepEqual(p, { client_id: 'c', scope: 'https://www.googleapis.com/auth/drive.file', redirect_uri: 'https://x.test/', response_type: 'token', prompt: 'consent', trigger_onepick: 'true', state: 's', login_hint: 'a@b.c' });
});
test('the picker’s answer is read, and only when it was asked for', () => {
  const ok = hash({ state: 'abc', access_token: 'T', expires_in: '3599', picked_file_ids: 'F1' });
  assert.ok(isPickerReturn(ok));
  assert.deepEqual(readPickerReturn(ok, asked, 2000), { fileId: 'F1', token: 'T', expiresIn: 3599 });
  assert.equal(readPickerReturn(ok, null, 2000).problem, 'unexpected');
  assert.equal(readPickerReturn(ok, { state: 'other', at: 1000 }, 2000).problem, 'unexpected');
  assert.equal(readPickerReturn(ok, asked, 1000 + 2 * 3600 * 1000).problem, 'unexpected');
  assert.equal(readPickerReturn(hash({ state: 'abc', error: 'access_denied' }), asked, 2000).problem, 'cancelled');
  assert.equal(readPickerReturn(hash({ state: 'abc', access_token: 'T' }), asked, 2000).problem, 'nothing-picked');
  assert.ok(!isPickerReturn({ search: '', hash: '' }));
  assert.ok(!isPickerReturn({ search: '?utm=1', hash: '#top' }));
});
test('files that can’t be joined are refused, with the reason', () => {
  const info = { name: 'joint.json', ownedByMe: false, canEdit: true };
  const good = addJointAccount(emptyJointLedger(), { openingBalance: 0, openingDate: '2027-01-01' });
  const why = (i, l) => joinProblem(i, l, isJointLedger);
  assert.equal(why(info, good), null);
  assert.match(why(null, null), /still shared/);
  assert.match(why({ ...info, name: 'personal.json' }, { ...good, name: 'Personal' }), /personal\.json.*isn’t a joint/);
  assert.match(why(info, null), /isn’t a joint/);
  assert.match(why({ ...info, ownedByMe: true }, good), /your own Google Drive/);
  assert.match(why({ ...info, canEdit: false }, good), /view only/);
  assert.match(why(info, emptyJointLedger()), /isn’t set up yet/);
});

for (const [name, fn] of queue) {
  try { await fn(); passed++; console.log(`  ok - ${name}`); }
  catch (err) { failed++; console.log(`  FAIL - ${name}\n    ${err.stack?.split('\n').slice(0, 4).join('\n    ')}`); }
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
