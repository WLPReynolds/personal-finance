/**
 * v0.15.33 "For sad bank" (Wayne, 1 Jan): he keeps the current account close
 * to £0 and moves money in from savings the day before it would dip. The
 * overdraft warning can now make that transfer, saved together with the
 * change that needs it.
 *
 *  - WHEN: the day before the account first dips (not the day before the
 *    spend), or today if that's when it dips.
 *  - HOW MUCH: enough to get back to £0, rounded UP to the next £5.
 *  - ONE ENTRY: a Sad Bank transfer that is still to come is increased rather
 *    than a second one added, working from the whole shortfall so the rounding
 *    happens once. If the dip comes before it, it's brought forward too. It is
 *    still to come while it's dated after today and ticked on neither side;
 *    after that it has to keep matching the bank, so a new one is added.
 *  - FROM WHERE: own current / savings accounts that can spare it on every day
 *    shown, not just that day. Ring-fenced ticket money and money in envelopes
 *    isn't spare. The joint accounts are left out, as a source and as something to cover (Wayne, 1 Jan).
 *
 * A Sad Bank transfer is recognised by its description, so ones typed in by
 * hand count; nothing extra is stored. Later dips are reported, not covered
 * early. Pure functions, no I/O.
 */
import { addTransaction, updateTransaction, balanceAsOf } from './ops.js';
import { envelopeConfig, envelopeHistory } from './envelopes.js';
import { ticketSettings } from './tickets.js';

export const SAD_BANK = 'For sad bank';
const ROUND_TO = 500; // £5

export const isSadBank = (t) => Boolean(t?.transferId) && /\bsad\s*bank\b/i.test(t.description ?? '');
export const roundUp = (pence) => Math.ceil(pence / ROUND_TO) * ROUND_TO;

function dayBefore(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
const later = (a, b) => (a > b ? a : b);
const canGive = (a) => a?.type === 'current' || a?.type === 'savings';
const legs = (ledger, transferId) => {
  const pair = ledger.transactions.filter((t) => t.transferId === transferId);
  return { from: pair.find((t) => t.direction === 'debit'), to: pair.find((t) => t.direction === 'credit') };
};
const without = (view, transferId) => (transferId ? { ...view, transactions: view.transactions.filter((t) => t.transferId !== transferId) } : view);

/** Days on which this account's balance can change, from `fromIso` (always included) to `toIso`. */
function daysOf(view, accountId, fromIso, toIso) {
  const days = new Set([fromIso]);
  for (const t of view.transactions) if (t.accountId === accountId && t.date > fromIso && t.date <= toIso) days.add(t.date);
  return [...days].sort();
}

/** Sad Bank transfers into this account that haven't happened yet, soonest first. */
function stillToCome(ledger, accountId, today, excludeIds) {
  return ledger.transactions
    .filter((t) => t.accountId === accountId && t.direction === 'credit' && t.date > today && isSadBank(t))
    .map((t) => legs(ledger, t.transferId))
    .filter(({ from, to }) => from && to && !excludeIds.has(from.accountId) && !from.reconciled && !to.reconciled && canGive(ledger.accounts.find((a) => a.id === from.accountId)))
    .sort((a, b) => a.to.date.localeCompare(b.to.date));
}

/** Did this change add, edit or remove a Sad Bank transfer itself? Then offering another would argue with it. */
export function changesSadBank(before, after) {
  const key = (l) => JSON.stringify(l.transactions.filter(isSadBank));
  return key(before) !== key(after);
}

/**
 * Ways to cover the first dip a change causes, the preferred one first
 * (increase the transfer that's coming, else a new one). Empty = nothing to offer.
 * @param {object} ledger   the changed ledger, not yet saved
 * @param {object} before   projected view before the change
 * @param {object} after    projected view after it
 * @param {object[]} problems  from limits.js newLimitProblems, soonest first
 * @param {{ today: string, excludeIds?: Set<string> }} o  excludeIds = joint accounts
 * @returns {{ account, dipDate, date, amount, existing: null|{ transferId, date, amount, sourceId } }[]}
 */
export function coverPlans(ledger, before, after, problems, { today, excludeIds = new Set() }) {
  const problem = problems.find((p) => p.account.type === 'current' && !excludeIds.has(p.account.id) && p.balance < 0);
  if (!problem) return [];
  const { account, date: dipDate } = problem;
  const fresh = { account, dipDate, date: later(dayBefore(dipDate), today), amount: roundUp(-problem.balance), existing: null };

  const coming = stillToCome(ledger, account.id, today, excludeIds);
  const pick = coming.filter((c) => c.to.date <= dipDate).at(-1) ?? coming[0];
  if (!pick) return [fresh];
  const { transferId, date: was, amount: wasAmount } = pick.to;
  const bare = without(after, transferId);
  let need = -balanceAsOf(bare, account, dipDate);
  if (was > dipDate) {
    // brought forward: it must still cover the dip it was put there for, if this change deepens that one as well
    const bareBefore = without(before, transferId);
    const own = daysOf(bareBefore, account.id, was, '9999-12-31').find((d) => balanceAsOf(bareBefore, account, d) < 0);
    const now = own ? balanceAsOf(after, account, own) : 0;
    if (now < 0 && now < balanceAsOf(before, account, own)) need = Math.max(need, -balanceAsOf(bare, account, own));
  }
  const increase = {
    account, dipDate,
    date: was <= dipDate ? was : fresh.date,
    amount: Math.max(roundUp(need), wasAmount),
    existing: { transferId, date: was, amount: wasAmount, sourceId: pick.from.accountId },
  };
  return was === fresh.date ? [increase] : [increase, fresh];
}

/**
 * Accounts the money could come from, each with what it can spare: the lowest
 * it gets from that day to `to`, after setting ring-fenced and envelope money
 * aside. Only accounts with something to spare. `balance` is on the day.
 * @returns {{ account, spare: number, balance: number }[]} in screen order
 */
export function coverSources(ledger, after, plan, { to, excludeIds = new Set() }) {
  const view = without(after, plan.existing?.transferId);
  const tickets = ticketSettings(ledger);
  const out = [];
  for (const account of ledger.accounts) {
    if (!canGive(account) || !account.active || account.id === plan.account.id || excludeIds.has(account.id) || account.openingDate > plan.date) continue;
    const envelopeId = sourceEnvelope(ledger, plan, account.id);
    const pot = envelopeConfig(account) ? envelopeHistory(view, account, envelopeId) : null;
    let spare = Infinity;
    for (const day of daysOf(view, account.id, plan.date, to)) {
      const held = tickets?.safeAccountId === account.id ? ringFencedOn(view, tickets, day) : 0;
      spare = Math.min(spare, balanceAsOf(view, account, day) - held);
      if (pot) spare = Math.min(spare, pot.rows.filter((r) => r.transaction.date <= day).at(-1)?.balance ?? pot.opening);
    }
    if (spare > 0) out.push({ account, spare, balance: balanceAsOf(view, account, plan.date) });
  }
  return out;
}

/** The envelope an increased transfer already comes out of (one envelope, same account), else null = Unallocated. */
function sourceEnvelope(ledger, plan, sourceId) {
  if (plan.existing?.sourceId !== sourceId) return null;
  const splits = legs(ledger, plan.existing.transferId).from?.envelopeSplits;
  return splits?.length === 1 ? splits[0].envelopeId : null;
}

/** Ticket money set aside in the ring-fence account on that day and not yet moved back. */
function ringFencedOn(view, tickets, day) {
  let held = tickets.broughtForward?.amount ?? 0;
  for (const t of view.transactions) {
    if (t.accountId !== tickets.safeAccountId || t.date > day || t.skipped) continue;
    if (t.ringFenceOf && t.direction === 'credit') held += t.amount;
    else if ((t.ticketReturn || t.projection?.kind === 'ticketReturn') && t.direction === 'debit') held -= t.amount;
  }
  return Math.max(held, 0);
}

/** The account to suggest: the one already used, else the one used last time, else whichever can spare most. */
export function suggestSource(ledger, plan, sources, amount) {
  const able = sources.filter((s) => s.spare >= amount);
  const last = ledger.transactions.filter((t) => isSadBank(t) && t.direction === 'debit')
    .reduce((a, t) => (!a || t.date >= a.date ? t : a), null);
  return (able.find((s) => s.account.id === plan.existing?.sourceId)
    ?? able.find((s) => s.account.id === last?.accountId)
    ?? [...able].sort((a, b) => b.spare - a.spare)[0])?.account.id ?? null;
}

/** The first day the account would still be below £0 with this amount moved in, or null. */
export function stillDips(after, plan, amount, { today, to }) {
  const view = without(after, plan.existing?.transferId);
  for (const day of daysOf(view, plan.account.id, today, to)) {
    const balance = balanceAsOf(view, plan.account, day) + (day >= plan.date ? amount : 0);
    if (balance < 0) return { date: day, balance };
  }
  return null;
}

/** Put the transfer in (or change the one that's coming). Returns the ledger to save. */
export function applyCover(ledger, plan, { sourceId, amount }) {
  if (!plan.existing) {
    return addTransaction(ledger, {
      accountId: plan.account.id, counterpartAccountId: sourceId, date: plan.date, amount, direction: 'credit', description: SAD_BANK,
    });
  }
  const { from, to } = legs(ledger, plan.existing.transferId);
  let next = updateTransaction(ledger, to.id, { amount, date: plan.date });
  if (from.accountId !== sourceId) {
    // another account pays: the old one's envelope means nothing there
    next = { ...next, transactions: next.transactions.map((t) => (t.id === from.id ? { ...t, envelopeSplits: null } : t)) };
    next = updateTransaction(next, from.id, { accountId: sourceId });
  }
  return next;
}
