/**
 * v0.15.31: keeps expense receipts in the person's own Drive, as ordinary
 * files in Finance/Receipts (design: claude/receipts-sync-design.md).
 *
 * syncReceipts() runs after a sync that reached Drive, with that sync's token.
 * One rule covers a new receipt, one added offline, one from before v0.15.31
 * and one whose reference was lost by restoring an old backup: a receipt on
 * this device, on a claim that doesn't list it, is uploaded and listed.
 *
 *   on this device, claim doesn't list it       → upload, then add the reference
 *   on this device, marked removed on the entry → delete the copy here
 *   on this device, its entry or claim has gone → delete the copy here, but only
 *                                                 if it had reached Drive
 *   removed here (queued by the app)            → the Drive file goes to Drive's bin
 *
 * Nothing is downloaded here: fetchReceipt() does that when one is opened.
 *
 * All I/O is injected:
 *   library: lib/photos.js · drive: src/drive.js · ledger(): the live copy
 *   saveRefs([{ entryId, ref }]) → Promise   (writes them to the ledger)
 *   record: { trash: [Drive file id], … } — this device only; changed in place
 */
import { isExpense, receiptFileName } from './expenses.js';
import { liveRefs, isGone, driveIdsInUse } from './receipts.js';
import { isPdf } from './photos.js';

export const RECEIPTS_FOLDER_NAME = 'Receipts';

/**
 * A stable key for a person, the same on all their devices with nothing to
 * sync: a short hash of their Google address (the address itself never goes
 * into the ledger, which for the joint account is shared).
 */
export async function personKey(email) {
  if (!email) return null;
  const bytes = new TextEncoder().encode(`receipts:${email.trim().toLowerCase()}`);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return `p-${[...hash.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

const mark = (id) => `-${id.replace(/-/g, '').slice(0, 12)}.`;
/** e.g. "2026-10-12-Premier-Inn-1a2b3c4d5e6f.pdf": readable in Drive, and unique. */
export function driveFileName(tx, meta) {
  return receiptFileName(tx, 1, 1, isPdf(meta) ? 'pdf' : 'jpg').replace(/\.(?=\w+$)/, mark(meta.id));
}

const refFrom = (meta, me, driveId) => ({
  id: meta.id, ...(meta.name ? { name: meta.name } : {}), type: meta.type, size: meta.size, addedAt: meta.addedAt, driveIds: { [me]: driveId },
});

/**
 * @returns {Promise<{ uploaded: number, removedHere: number, binned: number, waiting: number, error: string|null }>}
 * An expired sign-in is thrown (err.auth); any other problem is reported and
 * retried on the next sync, without holding up the other receipts.
 */
export async function syncReceipts({ drive, token, library, me, ledger, saveRefs, record, folderName = 'Finance' }) {
  const result = { uploaded: 0, removedHere: 0, binned: 0, waiting: 0, error: null };
  const txs = new Map(ledger().transactions.map((t) => [t.id, t]));
  const drop = [];
  const toUpload = [];
  for (const m of await library.list()) {
    const tx = txs.get(m.entryId);
    if (tx && isExpense(tx)) {
      if (isGone(tx, m.id)) drop.push(m.id);
      else if (!liveRefs(tx).find((r) => r.id === m.id)?.driveIds?.[me]) toUpload.push({ meta: m, tx });
    } else if (m.driveId) drop.push(m.id);
  }
  if (drop.length) { await library.remove(drop); result.removedHere = drop.length; }

  const refs = [];
  let folderId = null;
  try {
    for (const { meta, tx } of toUpload) {
      try {
        // already up there, but the reference never got written (or was lost)
        let driveId = meta.driveFor === me ? meta.driveId ?? null : null;
        if (!driveId) {
          const blob = await library.get(meta.id);
          if (!blob) continue; // deleted a moment ago
          folderId ??= await drive.findOrCreateFolder(token, RECEIPTS_FOLDER_NAME, await drive.findOrCreateFolder(token, folderName));
          // An upload can finish without the reply getting back. The try is
          // noted first, so the next one looks for that file before adding another.
          if (meta.tried) driveId = (await drive.listFiles(token, folderId)).find((f) => f.name.includes(mark(meta.id)))?.id ?? null;
          else await library.patch(meta.id, { tried: true });
          driveId ??= (await drive.createBlobFile(token, folderId, driveFileName(tx, meta), blob, meta.type)).id;
          await library.patch(meta.id, { driveId, driveFor: me });
          result.uploaded++;
        }
        refs.push({ entryId: meta.entryId, ref: refFrom(meta, me, driveId) });
      } catch (err) {
        if (err?.auth) throw err;
        result.waiting++;
        result.error = err?.message ?? String(err);
      }
    }
  } finally {
    if (refs.length) {
      // taken off while it was uploading? Then the file isn't wanted
      const here = new Set((await library.list()).map((m) => m.id));
      record.trash.push(...refs.filter((r) => !here.has(r.ref.id)).map((r) => r.ref.driveIds[me]));
      const keep = refs.filter((r) => here.has(r.ref.id));
      if (keep.length) await saveRefs(keep);
    }
  }

  for (const id of [...new Set(record.trash)]) {
    try {
      // back in use (a clash was settled the other way): leave it
      if (!driveIdsInUse(ledger(), me).has(id)) { await drive.trashFile(token, id); result.binned++; }
      record.trash = record.trash.filter((x) => x !== id);
    } catch (err) {
      if (err?.auth) throw err;
      result.error ??= err?.message ?? String(err);
    }
  }
  return result;
}

/**
 * Fetch one receipt from this person's Drive and keep it on this device.
 * → Blob. Throws a message fit to show.
 */
export async function fetchReceipt({ drive, token, library, me, tx, id }) {
  const have = await library.get(id);
  if (have) return have;
  const ref = liveRefs(tx).find((r) => r.id === id);
  const driveId = ref?.driveIds?.[me];
  if (!driveId) throw new Error('That receipt isn’t in your Google Drive');
  const got = await drive.downloadBlob(token, driveId);
  if (!got) throw new Error('That receipt is no longer in your Google Drive');
  const blob = new Blob([got], { type: ref.type });
  const meta = { id, entryId: tx.id, size: blob.size, type: ref.type, addedAt: ref.addedAt, driveId, driveFor: me };
  if (ref.name) meta.name = ref.name;
  await library.keep(meta, blob);
  return blob;
}
