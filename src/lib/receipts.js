/**
 * v0.15.31: references to expense receipts, on the entry they belong to
 * (design: claude/receipts-sync-design.md). The receipt itself is an ordinary
 * JPEG or PDF in the person's own Drive (lib/receipts-sync.js) and a cached
 * copy on each device that has opened it (lib/photos.js). The entry only says
 * which receipts it has and where they are:
 *
 *   entry.receipts = [
 *     { id, name?, type, size, addedAt, driveIds: { [personKey]: Drive file id } },
 *     { id, gone: true },        // removed: stays as a marker, so no copy can bring it back
 *   ]
 *
 * It sits NEXT TO entry.expense, not inside it: v0.15.30 and earlier rebuild
 * `expense` from the fields they know whenever a claim is edited, which would
 * drop it. Unknown fields on the entry itself are kept by every version.
 *
 * A reference is written only once the file is in Drive, so another device
 * never sees one it can't fetch. Pure functions: no DOM, no I/O.
 */

const marked = (tx) => Boolean(tx?.expense && typeof tx.expense === 'object');
const refsOf = (tx) => (Array.isArray(tx?.receipts) ? tx.receipts.filter((r) => r && r.id) : []);

/** The receipts an entry has in Drive (removed ones left out). None if it isn't a claim. */
export const liveRefs = (tx) => (marked(tx) ? refsOf(tx).filter((r) => !r.gone) : []);
/** Was this receipt taken off the entry? */
export const isGone = (tx, id) => refsOf(tx).some((r) => r.id === id && r.gone);

/** One fixed order whatever device writes it: oldest first, removal markers last. */
function inOrder(list) {
  const key = (r) => `${r.gone ? '1' : '0'}|${r.addedAt ?? ''}|${r.id}`;
  return [...list].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

/**
 * Two copies of an entry's receipts → one. Both sides' additions are kept, a
 * removal beats a copy that's still there, and Drive ids are combined.
 */
export function mergeReceipts(a, b) {
  const byId = new Map();
  for (const r of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]) {
    if (!r?.id) continue;
    const had = byId.get(r.id);
    if (!had) byId.set(r.id, r);
    else if (had.gone || r.gone) byId.set(r.id, { id: r.id, gone: true });
    else byId.set(r.id, { ...r, ...had, driveIds: { ...(r.driveIds ?? {}), ...(had.driveIds ?? {}) } });
  }
  return inOrder([...byId.values()]);
}

function mapEntries(ledger, ids, fn) {
  let changed = false;
  const transactions = ledger.transactions.map((t) => {
    if (!ids.has(t.id)) return t;
    const next = fn(t);
    if (next !== t) changed = true;
    return next;
  });
  return changed ? { ...ledger, transactions, lastModified: new Date().toISOString() } : ledger;
}

/**
 * Add references: [{ entryId, ref }]. Skips an entry that has gone or is no
 * longer a claim, and a receipt that was removed meanwhile. The same ledger
 * back means nothing changed.
 */
export function addRefs(ledger, list) {
  const byEntry = new Map();
  for (const { entryId, ref } of list) byEntry.set(entryId, [...(byEntry.get(entryId) ?? []), ref]);
  return mapEntries(ledger, new Set(byEntry.keys()), (t) => {
    if (!marked(t)) return t;
    const receipts = mergeReceipts(refsOf(t), byEntry.get(t.id));
    return JSON.stringify(receipts) === JSON.stringify(t.receipts ?? []) ? t : { ...t, receipts };
  });
}

/**
 * Take receipts off entries, leaving a marker for each.
 * @param {Iterable<string>|null} receiptIds null = every receipt on those entries
 */
export function removeRefs(ledger, entryIds, receiptIds = null) {
  const which = receiptIds === null ? null : new Set(receiptIds);
  return mapEntries(ledger, new Set(entryIds), (t) => {
    if (!refsOf(t).some((r) => !r.gone && (!which || which.has(r.id)))) return t;
    return { ...t, receipts: inOrder(refsOf(t).map((r) => (!which || which.has(r.id) ? { id: r.id, gone: true } : r))) };
  });
}

/** This person's Drive files still in use anywhere in the ledger. */
export function driveIdsInUse(ledger, me) {
  const out = new Set();
  for (const t of ledger?.transactions ?? []) for (const r of liveRefs(t)) if (r.driveIds?.[me]) out.add(r.driveIds[me]);
  return out;
}

/** Drive files a change stopped using (receipt removed, claim unmarked, entry deleted). */
export function droppedDriveIds(before, after, me) {
  if (!me) return [];
  const still = driveIdsInUse(after, me);
  return [...driveIdsInUse(before, me)].filter((id) => !still.has(id));
}

/**
 * Every receipt an entry has, from the device's own list and the entry's
 * references together, oldest first:
 * [{ id, name, type, size, addedAt, local, inDrive }]
 */
export function receiptsFor(tx, metas, me = null) {
  const refs = new Map(liveRefs(tx).map((r) => [r.id, r]));
  const out = metas
    .filter((m) => m.entryId === tx.id && !isGone(tx, m.id))
    .map((m) => ({ id: m.id, name: m.name ?? null, type: m.type, size: m.size, addedAt: m.addedAt, local: true, inDrive: Boolean(refs.get(m.id)?.driveIds?.[me]) }));
  const have = new Set(out.map((r) => r.id));
  for (const r of refs.values()) {
    if (!have.has(r.id)) out.push({ id: r.id, name: r.name ?? null, type: r.type, size: r.size, addedAt: r.addedAt, local: false, inDrive: Boolean(r.driveIds?.[me]) });
  }
  return out.sort((a, b) => (`${a.addedAt}|${a.id}` < `${b.addedAt}|${b.id}` ? -1 : 1));
}
