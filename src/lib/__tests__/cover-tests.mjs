// Run with: node src/lib/__tests__/cover-tests.mjs
// v0.15.33 "For sad bank" (Wayne, 1 Jan): cover a dip from savings, the day
// before, rounded up to £5, increasing a transfer that's still to come.
import assert from 'node:assert/strict';
import { emptyLedger, addAccount, addTransaction, updateTransaction, balanceAsOf } from '../ops.js';
import { addRecurring, withProjections } from '../schedule.js';
import { setReconciled } from '../reconcile.js';
import { newEnvelope } from '../envelopes.js';
import { setTicketSettings, addRingFence, ticketSettings } from '../tickets.js';
import { newLimitProblems } from '../limits.js';
import { coverPlans, coverSources, suggestSource, stillDips, applyCover, changesSadBank, roundUp, isSadBank } from '../cover.js';

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ok - ${name}`); } catch (err) { failed++; console.log(`  FAIL - ${name}`); console.log(`    ${err.stack}`); }
}
const TODAY = '2027-01-01';
const TO = '2027-04-30';
const view = (l) => withProjections(l, TO, new Set(), { today: TODAY });

function setup({ current = 0, savings = 100000, extra = {} } = {}) {
  let r = addAccount(emptyLedger(), { name: 'Current', type: 'current', institution: 'other', openingBalance: current, openingDate: '2026-10-01' });
  const cur = r.account.id;
  r = addAccount(r.ledger, { name: 'Savings', type: 'savings', institution: 'other', openingBalance: savings, openingDate: '2026-10-01', ...extra });
  const sav = r.account.id;
  r = addAccount(r.ledger, { name: 'Small', type: 'savings', institution: 'other', openingBalance: 2000, openingDate: '2026-10-01' });
  const small = r.account.id;
  r = addAccount(r.ledger, { name: 'Card', type: 'credit', institution: 'other', openingBalance: 0, openingDate: '2026-10-01', creditCard: { statementWorkingDay: 13 } });
  return { ledger: r.ledger, cur, sav, small, card: r.account.id };
}
const spend = (l, accountId, amount, date, description = 'x') => addTransaction(l, { accountId, date, amount, direction: 'debit', description });
const sad = (l, s, amount, date, from = s.sav, description = 'For sad bank') =>
  addTransaction(l, { accountId: s.cur, counterpartAccountId: from, date, amount, direction: 'credit', description });
function offer(before, next, o = {}) {
  const b = view(before);
  const a = view(next);
  const plans = coverPlans(next, b, a, newLimitProblems(b, a, TODAY, TO), { today: TODAY, ...o });
  return { a, plans, sources: (i = 0) => coverSources(next, a, plans[i], { to: TO, ...o }) };
}
const acc = (l, id) => l.accounts.find((a) => a.id === id);
const sadLegs = (l) => l.transactions.filter(isSadBank);

console.log('when and how much');
test('the day before the dip, rounded up to the next £5; an exact £5 stays', () => {
  assert.deepEqual([1, 499, 500, 501, 4230].map(roundUp), [500, 500, 500, 1000, 4500]);
  const s = setup();
  const next = spend(s.ledger, s.cur, 4230, '2027-01-10');
  const { plans } = offer(s.ledger, next);
  assert.equal(plans.length, 1);
  assert.equal(plans[0].date, '2027-01-09');
  assert.equal(plans[0].amount, 4500);
});
test('the day before the DIP, not the spend: a bill on the 20th', () => {
  const s = setup({ current: 10000 });
  const { ledger } = addRecurring(s.ledger, { description: 'Bill', kind: 'out', accountId: s.cur, toAccountId: null, amount: 9500, everyMonths: 1, day: 20, startDate: '2027-01-01', endDate: '2027-01-31', shift: 'none' });
  const { plans } = offer(ledger, spend(ledger, s.cur, 1000, TODAY));
  assert.deepEqual([plans[0].date, plans[0].amount], ['2027-01-19', 500]);
});
test('a dip today is covered today', () => {
  const s = setup();
  assert.equal(offer(s.ledger, spend(s.ledger, s.cur, 100, TODAY)).plans[0].date, TODAY);
});
test('no offer for a card, a savings account or the joint account', () => {
  const s = setup();
  assert.equal(offer(s.ledger, spend(s.ledger, s.card, 5000, TODAY)).plans.length, 0);
  assert.equal(offer(s.ledger, spend(s.ledger, s.small, 5000, TODAY)).plans.length, 0);
  assert.equal(offer(s.ledger, spend(s.ledger, s.cur, 5000, TODAY), { excludeIds: new Set([s.cur]) }).plans.length, 0);
});

console.log('one entry');
test('a transfer still to come is increased, rounding the total once', () => {
  const s = setup();
  const base = sad(spend(s.ledger, s.cur, 4230, '2027-01-10'), s, 4500, '2027-01-09');
  // £2.70 spare absorbs a small spend: no warning at all
  assert.equal(offer(base, spend(base, s.cur, 270, '2027-01-10')).plans.length, 0);
  const next = spend(base, s.cur, 1500, '2027-01-10');
  const { plans, a } = offer(base, next);
  assert.equal(plans.length, 1);
  assert.deepEqual([plans[0].date, plans[0].amount, plans[0].existing.amount], ['2027-01-09', 6000, 4500]); // 57.30, not 45 + 15
  const done = applyCover(next, plans[0], { sourceId: s.sav, amount: 6000 });
  assert.equal(sadLegs(done).length, 2, 'still one transfer');
  assert.equal(balanceAsOf(done, acc(done, s.cur), '2027-01-10'), 270);
  assert.equal(balanceAsOf(done, acc(done, s.sav), '2027-01-10'), 94000);
  assert.equal(done.transfers[0].amount, 6000);
  assert.equal(stillDips(a, plans[0], 6000, { today: TODAY, to: TO }), null);
});
test('a dip before it: increased and brought forward, still covering what it was for; or a separate one', () => {
  const s = setup({ current: 200 });
  const base = sad(spend(s.ledger, s.cur, 20000, '2027-01-20'), s, 20000, '2027-01-19', s.sav, 'Sad Bank top-up');
  const next = spend(base, s.cur, 500, TODAY);
  const { plans } = offer(base, next);
  assert.deepEqual([plans[0].date, plans[0].amount], [TODAY, 20500]); // 3.00 today, 203.00 on the 20th
  assert.deepEqual([plans[1].date, plans[1].amount, plans[1].existing], [TODAY, 500, null]);
  const done = applyCover(next, plans[0], { sourceId: s.sav, amount: 20500 });
  assert.deepEqual(sadLegs(done).map((t) => [t.date, t.amount]), [[TODAY, 20500], [TODAY, 20500]]);
  assert.equal(balanceAsOf(done, acc(done, s.cur), '2027-01-20'), 200);
});
test('once its date has arrived, or it is ticked on either side, a new one is added', () => {
  const s = setup();
  const today = sad(spend(s.ledger, s.cur, 4500, TODAY), s, 4500, TODAY);
  assert.equal(offer(today, spend(today, s.cur, 1000, TODAY)).plans[0].existing, null);
  const coming = sad(spend(s.ledger, s.cur, 4500, '2027-01-10'), s, 4500, '2027-01-09');
  for (const leg of sadLegs(coming)) {
    const ticked = setReconciled(coming, leg.id, true);
    assert.equal(offer(ticked, spend(ticked, s.cur, 1000, '2027-01-10')).plans[0].existing, null);
  }
});
test('an ordinary transfer from savings is left alone', () => {
  const s = setup();
  const base = sad(spend(s.ledger, s.cur, 4500, '2027-01-10'), s, 4500, '2027-01-09', s.sav, 'Holiday');
  assert.equal(offer(base, spend(base, s.cur, 1000, '2027-01-10')).plans[0].existing, null);
});
test('changing the Sad Bank transfer itself is noticed, other changes aren’t', () => {
  const s = setup();
  const base = sad(s.ledger, s, 4500, '2027-01-09');
  assert.equal(changesSadBank(base, updateTransaction(base, sadLegs(base)[0].id, { amount: 1000 })), true);
  assert.equal(changesSadBank(base, spend(base, s.cur, 1000, TODAY)), false);
});

console.log('from where');
test('only accounts that can spare it later too; never cards or the joint account', () => {
  const s = setup();
  const base = spend(s.ledger, s.sav, 98000, '2027-02-01', 'Car'); // £1,000 now, £20 from February
  const next = spend(base, s.cur, 4230, '2027-01-10');
  const r = offer(base, next);
  assert.deepEqual(r.sources().map((x) => [x.account.name, x.spare, x.balance]), [['Savings', 2000, 100000], ['Small', 2000, 2000]]);
  assert.equal(suggestSource(next, r.plans[0], r.sources(), 4500), null);
  assert.deepEqual(coverSources(next, r.a, r.plans[0], { to: TO, excludeIds: new Set([s.sav]) }).map((x) => x.account.name), ['Small']);
});
test('an increase counts the money already promised as available, and can change account', () => {
  const s = setup();
  const base = sad(spend(s.ledger, s.cur, 1900, '2027-01-10'), s, 2000, '2027-01-09', s.small);
  const same = offer(base, spend(base, s.cur, 50, '2027-01-10'));
  assert.equal(same.plans.length, 0);
  const next = spend(base, s.cur, 1000, '2027-01-10');
  const r = offer(base, next);
  assert.equal(r.sources().find((x) => x.account.name === 'Small').spare, 2000);
  assert.equal(suggestSource(next, r.plans[0], r.sources(), 3000), s.sav, 'Small can’t spare £30');
  const done = applyCover(next, r.plans[0], { sourceId: s.sav, amount: 3000 });
  assert.equal(done.transfers[0].fromAccountId, s.sav);
  assert.equal(balanceAsOf(done, acc(done, s.small), TO), 2000);
  assert.equal(balanceAsOf(done, acc(done, s.sav), TO), 97000);
  assert.equal(sadLegs(done).length, 2);
});
test('money in envelopes isn’t spare', () => {
  const s = setup({ extra: { envelopes: { enabled: true, list: [newEnvelope('Health', 97000)] } } });
  const r = offer(s.ledger, spend(s.ledger, s.cur, 1000, TODAY));
  assert.equal(r.sources()[0].spare, 3000);
});
test('ring-fenced ticket money isn’t spare', () => {
  const s = setup();
  let r = addAccount(s.ledger, { name: 'Pots', type: 'savings', institution: 'other', openingBalance: 50000, openingDate: '2026-10-01', envelopes: { enabled: true, list: [{ id: 'T', name: 'Transport', openingBalance: 50000 }] } });
  let l = setTicketSettings(r.ledger, { enabled: true, cardAccountId: s.card, envelopeAccountId: r.account.id, envelopeId: 'T', safeAccountId: s.sav, returnAccountId: s.cur, startDate: '2026-12-01' });
  l = spend(l, s.card, 15000, TODAY, 'Train');
  l = addRingFence(l, ticketSettings(l), l.transactions.at(-1).id);
  const o = offer(l, spend(l, s.cur, 1000, '2027-01-02'));
  const savings = o.sources().find((x) => x.account.id === s.sav);
  assert.deepEqual([savings.balance, savings.spare], [115000, 100000]);
  assert.ok(!o.sources().some((x) => x.account.name === 'Pots'), 'everything in Pots is in an envelope');
});
test('suggests the account used last time', () => {
  const s = setup();
  const base = sad(s.ledger, s, 500, '2026-12-01', s.small);
  const next = spend(base, s.cur, 1000, TODAY);
  const r = offer(base, next);
  assert.equal(suggestSource(next, r.plans[0], r.sources(), 500), s.small);
});

console.log('later dips');
test('a later dip is reported, not covered early', () => {
  const s = setup();
  const next = spend(spend(s.ledger, s.cur, 1000, '2027-01-10'), s.cur, 2000, '2027-02-10');
  const { plans, a } = offer(s.ledger, next);
  assert.equal(plans[0].amount, 1000);
  assert.deepEqual(stillDips(a, plans[0], 1000, { today: TODAY, to: TO }), { date: '2027-02-10', balance: -2000 });
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
