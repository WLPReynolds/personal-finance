# Personal Finance

Personal finance PWA — replaces the Budget/Monzo Pots/Holiday Spends spreadsheets.
Same pattern as the ticket tracker: static PWA on GitHub Pages, deployed
manually via the GitHub web UI, zero npm dependencies.

## Status: v0.16.2 — Share the joint account, or join one; v0.16.1 — File picker test page (`picker-test/`, temporary); v0.16.0 — Linked transfers with the joint account; v0.15.34 — Deletes that also warn go through; v0.15.33 — Cover a dip from savings (“For sad bank”); v0.15.32 — PDF label on receipt tiles; v0.15.31 — Expense receipts in your own Drive; v0.15.9 — PDF receipts, line icons; v0.15.8 — Expense claims, neutral first-run setup, iPhone ≡ install step; v0.15.6 — An open tab notices a newer version; v0.15.5 — Export pills only for accounts with data in the dates; v0.15.4 — Export to Excel; v0.15.3 — Weekly and Fortnightly repeats; v0.15.2 — Find shows only the account pills with a match; v0.15.1 — History search shows only accounts with a match; v0.15.0 — Find: history + live in one search; v0.14.10: history search from 3 letters; v0.14.9: history window; v0.14.8: history imported from Excel (read only); v0.14.6: ring-fenced money back fix, grid order

**v0.16.2: sharing the joint account** (design: Project doc `claude/joint-account-sharing-design.md`).
- **Settings > Joint account** now starts with **Set up a new joint account** or **Join one that's been shared with you**.
- The person whose Drive holds it shares it from the app (**Share it with the other person…**), by Google email, and can
  stop sharing there. Only `joint.json` is shared.
- Joining opens Google's full-page file picker (`src/lib/picker.js`). The in-page one needs third-party cookies, which
  installed iPhone apps block. The picked file is checked before anything on the device changes.
- A device that joined syncs straight to that file by id. It never creates a joint file or folder, and makes no joint
  backups: those come from the devices of the person whose Drive it's in.
- Google Cloud: the Picker API is enabled, and `https://finance.slightlygood.app/` is an authorised redirect address
  on the OAuth client. No API key.

**v0.16.0: linked transfers with the joint account** (design: Project doc `claude/v0.16.0-design.md`).
- A transfer between one of your own accounts and the joint account is one action. Each file keeps its own
  half (your half in personal.json, the other in joint.json), tied together by a `link`, not a `transferId`.
- A change made on the joint side reaches the owner's half once both files have synced, with a note on the
  entry. It never changes a half that has been reconciled: that shows **The two halves don't match** with a
  button for each figure. A half that is missing shows the same way. Nothing is fixed silently.
- A recurring payment into the joint account is one item in joint.json, so the joint forecast is the same for
  both people. Only its owner sees which of their accounts it comes from, and only its owner can change that.
- **Settings > Joint account**: your name on the joint account, and **Link transfers**, which pairs up
  entries and recurring items made before this version. Nothing is linked until you say so.
  Anything you say no to stays away (kept per device).
- The joint account can be moved with ▲▼ in the accounts list. The position is kept per device.
- Linked payments don't count in "Spent this month" but still show in "Next 7 days". "For sad bank" leaves the
  joint account out.
- **Both devices need v0.16.0 before you link anything.** An older version keeps the links but changes only one half.

**v0.15.34:** when one message box came straight after another (Delete, then the overdraft warning), the second
one's answer was ignored, so the delete never happened. The next box now waits until the last has fully closed.

**v0.15.33: cover a dip from savings.** When saving something would take a current account below £0, the
warning also offers **Cover it from savings**: a linked “For sad bank” transfer, the day before the dip
(today if it dips today), rounded up to the next £5, saved together with the change.
- Only your own current and savings accounts that can spare the amount on every day shown are listed, with
  what each would have left. Ring-fenced ticket money and money in envelopes isn't counted as spare. Not the
  joint account yet (v0.16.0).
- A Sad Bank transfer still to come (dated after today, not ticked) is **increased**, and brought forward if
  the dip comes first; or tick to add a separate one. It's recognised by “sad bank” in the description, so
  ones typed in by hand count.
- If the account would still dip on a later day, it says so; it doesn't move that money early.

**v0.15.32:** a PDF receipt's tile is a page with a red **PDF** label. A receipt still only in Drive shows
what it is (PDF or picture) with a small cloud, instead of just a cloud.

**v0.15.31: receipts in your own Drive** (design: Project doc `claude/receipts-sync-design.md`)
- With Drive sync on, expense receipts are uploaded to **Finance/Receipts** as ordinary JPEGs and PDFs
  after each sync, including ones added by earlier versions. Your other devices show them with a cloud
  icon and fetch each one when it's tapped or shared. With sync off, they stay on the device as before.
- The entry holds only references (`entry.receipts`, beside `expense`), merged on their own so a
  background upload never causes a clash. Removing a receipt, unmarking the claim, deleting the entry or
  ⚙ **Delete receipts of paid claims** puts the Drive file in Drive's bin and removes other devices' copies.
- ⚙ → Expense claims says how many are in Drive or waiting. Code: `src/lib/receipts.js`,
  `src/lib/receipts-sync.js`. Joint receipts go to the Drive of whoever added them; sending them to the
  other person comes with joint sharing.

**v0.15.9:** receipts can be **PDFs** as well as photos (iPhone: Choose File opens the Files app).
PDFs are kept as they are, up to 10 MB each, shown as a document tile with the file name; tapping a
receipt opens it; they share and download as `date-description.pdf`. The 🧾 / 📷 emoji are replaced by
line icons in the ticket tracker's style (its receipt icon, and a paperclip with the count). "Photos"
is now "receipts" throughout — ⚙ **Delete receipts of paid claims**. The phone header's Expense claims
line shows only while claims are unpaid (to claim or submitted). Fixed: photo previews in an entry
showed as broken images.

**v0.15.8: Expense claims** (design: Project doc `claude/expense-claims-design.md`)
- ⚙ → Accounts → Edit → **Can have expense claims**. Only ticked accounts show anything new.
- On a ticked account, a money-out entry has a **Business expense** tick: **Details** (free text),
  **Claim amount** (blank = the whole entry; never more than it — lowering the entry pulls it down)
  and optional **receipt photos** (camera or library, shrunk to ~1600 px JPEG). Works on an entry
  added days earlier.
- **Claim list** (the "🧾 Expense claims" line on the phone header, the 🧾 button on the grid
  header, or ⚙ → Expense claims): To claim / Submitted / Paid, each with a count and total; tick to
  move a claim on, untick to move it back; **Add from recent entries** (last 60 days) fills several in
  turn; **Select to share** → the Share sheet with the photos and a text summary (or, where the
  browser can't share files, the photos download and the text is copied).
- (Until v0.15.31, see above) Photos are kept **on this device only** (their own IndexedDB database, encrypted while the lock is
  on), never in the ledger, Drive, backups or exports. ⚙ → **Delete photos of paid claims** removes
  only Paid claims' photos, after saying how many and how much space. Deleting an entry, or unticking
  Business expense, deletes its photos (it asks first).
- `entry.expense` and `account.expenseClaims` are ordinary fields: they sync, merge and survive older
  versions. Unticking an account hides its claims without deleting them.
- First run: a neutral **Set up your accounts** (name, type, bank, balance; add as many as you like)
  instead of the Budget-sheet three. iPhone install step 1 mentions the **≡** button in the address bar.

**v0.15.6:** a tab left open (a desktop browser, mostly) now notices when a newer version has
been deployed. When you come back to the tab (at most every 10 minutes), and every hour while it stays
in view, the app asks GitHub Pages for `index.html` and compares its version stamp with the code it is
running. If the deployed version is newer, a bar says **"A newer version (vX) is available — Tap to
reload"**. It never reloads by itself, so an open dialog or a half-typed entry is safe. Offline, or
when an older or cached page comes back, it says nothing. (The v0.13.2 bar for a half-arrived deploy
is unchanged.)

**v0.15.5:** in Export to Excel, only the accounts with data between the From and To dates get a
pill (all of them while the dates are the wrong way round); a hidden pill's account is never exported.

**v0.15.4: Export to Excel** (⚙ → Export to Excel…)
- Any From/To dates, from the earliest imported history up to 12 months ahead; projected
  (not yet confirmed) entries optional once To is in the future.
- Any accounts, each optional (joint included when it's on). History accounts keep their own
  names; only one with exactly the same name as a live account carries on in that column.
- Laid out like Budget.xlsx: a sheet per year, Date / Description, a Credit / Debit / Balance
  block per account (plus Envelope on envelope accounts and ✓ for reconciled), a Status column,
  a medium vertical border between accounts, a thin line at each new month. Values only.
- Each sheet starts with Brought forward. Grey cells where an account has no data (before it
  opened, after it closed). Statement rows in upper case, tinted the card's colour; projected rows
  in grey italics. An exported history year imports back into History.
- Written on the device by `src/lib/xlsx-write.js` (no library); rows from `src/lib/excel-export.js`.

**v0.15.3:** recurring items can repeat **Weekly** or **Fortnightly** (their own choices in
Repeats, stored as every 7 / 14 days), and "Every so many days" now goes down to 7. Items under
31 days can fall more than once a month, so their occurrences are keyed by the payment's own
date (`YYYY-MM-DD`) instead of the month (`isDateKeyed` in `lib/schedule.js`); items of 31 days
or more are keyed by month as before, so nothing already confirmed or skipped moves. The ticket
tracker amount isn't offered for these (its figure is monthly). The entry dialog says "Skip this
one" / "Save for this one only". Older versions read a weekly/fortnightly item as roughly monthly,
so keep both devices on 0.15.3 before adding one. Once an item has confirmed entries, its repeat can't
switch between weekly/fortnightly and the monthly kinds, and a weekly/fortnightly item can't
change its gap or first date (`frequencyChangeBlocked`): the confirmed entries would no longer
line up and would show again as projected. The editor says to end it and add a new item.

**v0.15.2:** in Find (phone and desktop, same code), once a search is typed only the
account pills with a match are shown (plus any already picked); with no search, all show.

**v0.15.1:** History search results showed a column for every account, because each
spreadsheet row carries every account's balance. Now only accounts with an amount on a
matching row get a column (`addTotals` in `lib/archive.js` skips balance-only cells).

**v0.15.0: Find** (design: Project doc `claude/finder-design.md`)
- **Find…** on the grid's toolbar and the phone's Summary opens a window (✕ only)
  that searches imported history, live entries and projections up to the grid's
  horizon (joint included when on). Same search rules as History (3 letters /
  Enter / ✕ clears; account chips). Desktop: Date · Description · one column per
  account (no balances); phone: a list. Totals per year + grand total, out and in
  apart. History rows carry a small history icon.
- **Links:** each history account (by name) can be "Same as" a live account —
  on the import's check page (exact-name suggestion) or ⚙ → History from Excel →
  **Link to your accounts…**. Stored as one `scheduledItems` record
  (`recordType: 'archiveLinks'`, id `archive-links`, `links: { key: accountId|null }`,
  null = decided "not linked"), so it syncs; personal file only. Older versions ignore it.
- **Internal moves:** same day, same amount, out + in from two different history
  accounts linked to the same live account → tagged, struck through, not counted.
- **Click a row:** live → Find closes and the grid row (phone: that account's
  entry) scrolls to the middle and flashes (`data-row-id` on grid rows and list
  entries); history → the History window at that row (`data-n`), on top of Find.
- Name suggestion fix: a label is only renamed to a bank's proper name when it IS
  that name ("BARCLAYCARD BT" stays "Barclaycard Bt", or it clashed with the card).
- Code: `src/lib/finder.js` (pure), `src/finder-ui.js`; `windowFrame`/`flashInto`
  shared from `src/archive-ui.js`. Tests: `finder-tests.mjs` (11), e2e
  `finder_v0150.py` (33).

**v0.14.10:** history search starts at 3 letters (a hint shows until then), or
straight away with **Enter** for something shorter ("BP"). A ✕ inside the
search box clears it (our own, so Firefox gets one too). e2e 70 checks.

**v0.14.9:** the history and import dialogs are "windows" (class `window`): a
title bar that never scrolls away with the ✕ always at its right, the content
scrolling underneath. They close **only** from the ✕ — not a tap outside, not
Escape (which also clears the search box). The history window is almost the
full screen width on desktop (up to 1800px). e2e `archive_v0148.py` now 64 checks.

**v0.14.8: history from Budget.xlsx** (⚙ → History from Excel)
- **Import:** choose the workbook; every year sheet is read on the device by a
  small built-in .xlsx reader (`src/lib/xlsx-read.js`, no library; it reads the
  values Excel saved, so formulas aren't run). Each Credit/Debit/Balance group
  gets a name, suggested from the labels above it. A generic label ("Current
  Account") is flagged on every sheet, because the bank can differ by year.
  Same name = same archive account across years. Names are remembered.
- **Check page, then import as it is:** dates out of order (only the stray row,
  with the dates either side), balances that don't follow from the row above,
  Brought forward ≠ last year's close, rows with no date. Nothing is changed:
  fix the spreadsheet and import again (that year is replaced). Rows from the
  first day of the app's own records (1 Oct 2026) are left out.
- **Viewer:** desktop = the spreadsheet grid (blank balance cells show the
  balance above, faded; month lines only between in-order rows; ⚠ date on a
  stray row with an explanation). Phone = a list. **Search** covers every year
  (all words must match) with a total row per year and a grand total; account
  chips filter; Sheet order / Date order (date order hides balances).
- **Storage:** IndexedDB record `archive` (encrypted with the lock), never in
  the ledger, `personal.json`, the merge or backups. With sync on, also
  `My Drive/Finance/Archive/archive-YYYY.json` so the other device can **Get
  from Drive**. **Delete imported history…** removes this device's copy and
  moves the Drive files to Drive's bin (30 days to recover). The other device
  keeps its copy until it's deleted there. Erase all data removes it too.
- Tests: `archive-tests.mjs` (33, incl. a real .xlsx fixture with made-up
  figures), e2e `archive_v0148.py` (57 checks).

**v0.14.6:**
- **Ring-fenced money back stays up to date after you confirm it.** It used to
  stop counting a statement once its money back was confirmed, so anything
  ring-fenced on that statement afterwards never came back (the card payment
  still included it → a false overdraft). Now the projection is everything
  ring-fenced on the statement **less what's already been moved back**; any
  difference shows as a 🔒 top-up row (ids `tkret:<month>:2`, `:3`… — still
  deterministic, so two devices merge to one).
- **⚙ → Ticket purchases → Already ring-fenced before that (£)** + **On the
  statement**: money ring-fenced by hand before the start date, for spends inside
  the card's brought-forward balance (e.g. a ticket bought before your records
  start). Added to that statement's money back; listed in its dialog.
- **Grid: credits before debits in every column.** A transfer row counted as a
  credit for every account, so a transfer *out* of the current account could
  sort ahead of that day's salary and show a false overdraft (the list view was
  right). Now within a day: money in, then transfers (money arriving before it's
  passed on), then money out.

**v0.14.3:** the recurring items list (⚙ → Manage recurring items) showed every
amount as £0.00. Display only: the stored amounts were always right. It had
been wrong since v0.11.

**v0.14.2:** a warning about a *different* account from the one you're
changing is listed as a **knock-on** and names the entry that causes it.
Example: a big Barclaycard spend → "Knock-on: … Current Account goes PAST its
overdraft limit on Fri, 13 Nov: −£… (was −£…) — from “Barclaycard payment”
(projected)." Warnings now compare day by day and report the first day
**this change** makes a balance worse past a line. An account already
overdrawn for other reasons is no longer reported on its old dates with the
wrong entry blamed. "(was …)" shows the balance that day before the change.


**v0.14.1:** a loan / credit account can have **envelopes**, so one account
(Klarna, Monzo Flex) can hold several reasons for borrowing. The envelope
figures read as amounts owed, like the header ("Sofa £200.00", not
−£200.00), in the chips, grid header, Envelopes view and move dialog. In
Account…, switching an account to Loan flips the envelopes' figures along with
the account's, and nothing stored changes. Repayments can go into one
envelope. Transfers out stay blocked. A loan is never offered as ticket
purchases' envelope account.


Everything from v0.4, plus **recurring items** (salary, direct debits,
subscriptions, card payments) that appear ahead of time as projected entries,
and (v0.7) **card statements**.

**New in v0.14.0 — joint account, stage 1** (design: `JOINT-STAGE1-DESIGN.md`)
- **Off on every device until you turn it on: ⚙ → Joint account → Turn on.**
  While it's off, the app does exactly what v0.13.2 did.
- The first device to turn it on makes **My Drive/Finance Joint/joint.json**
  and asks for the joint account's opening balance and date (defaults to your
  own opening date, 1 Oct 2026). Any other device that turns it on finds
  that file and takes its contents.
- The **Joint account** (purple, people icon) is pinned as the first grid
  column and the first phone tab. It takes entries and recurring items like
  any other account (bills going out, a "From Alison" credit coming in).
- **Kept apart from your own data**: its own file, folder, local copy, sync,
  daily backups (My Drive/Finance Joint/backups) and clash dialog (titled
  "Joint account"). Nothing joint is ever written to `personal.json`. A joint
  sync problem shows on the joint status only.
- **No transfers between your accounts and the joint account yet.** That's
  v0.15.0 (linked transfers). Until then, enter money in and out on each side
  as you do today. The app won't offer the joint account as the other side of
  a transfer, and refuses to save one if it somehow gets there.
- **The sync chip** has a small people-icon dot for the joint file: green =
  synced, amber = waiting (tap to sync), red = clash or error. Tapping the
  chip syncs both files and says how each went. One Google sign-in covers
  both. On phones the dot takes the cloud icon's place, so the top bar keeps
  its size.
- ⚙ also has **Joint backups…**, **Download joint export** (a
  `finance-joint-…json` file; Import puts it back into the joint account
  only, never into yours) and **Turn off on this device** (it disappears from
  the screen, and the Drive file and this device's copy stay; turning it back
  on carries on where it left off). "Remove joint data from this device"
  appears while it's off.
- **Overdraft and credit limits, with warnings (never blocks).** Account… has
  an **Arranged overdraft limit** (current, savings, joint) or a **Credit
  limit** (cards). Saving anything (an entry, a transfer, a recurring item, a
  confirmed month, a delete) that would take an account past a line, from
  today to the end of what's shown, asks first, naming the first date and the
  balance. "Cancel" keeps the form open. The lines:
  - **overdrawn**, with no overdraft (red);
  - **into the overdraft** (amber);
  - **past the overdraft limit** (red);
  - **over the credit limit** (red).

  Only what the change itself makes worse is warned about. An account
  already shown overdrawn isn't nagged about on every unrelated save. On
  screen, the header (and the phone banner) says "⚠ Overdrawn from Tue, 20
  Oct" and the like, and those balances are filled amber or red in the grid
  and list (coloured text where the account didn't change on that row). "Show
  3 more months" brings any new ones into view.
- **Loan / credit account** (new account type). Shown as **"Owed £x"**.
  Repayments in work as normal. **Money can't be transferred out of one**:
  the choices are greyed out, and the app refuses, the one hard block.
  Interest isn't worked out; add any charge or interest as an entry (the
  buttons read "Charge / interest" and "Repayment"). It's stored as the
  negative balance it always was, so an older version still shows the right
  figure. To convert an account: Account… → Type → Loan / credit account. The
  figure flips to the amount owed and no amounts change. This is refused if
  anything already transfers money out of it. (v0.14.1: envelopes are
  allowed on a loan.)
- **Phone Summary page.** In the list view the app opens on **Summary**,
  the first tab. It shows each visible account's header card (balance today,
  end of month, statement line, limit warning, envelope chips) under its
  name. Tap a card for that account; the Summary tab or a swipe right from the
  first account goes back. There's no + on Summary. ⚙ → Layout → "In the
  list (phone), open on: Summary / First account". The desktop grid is
  unchanged.
- **Fix: grid header when scrolled.** The Credit/Debit/Balance row now
  stays tucked under the account headers when you scroll. It used to sit
  a line too high when a card's statement line or the envelope balances made
  the headers taller than usual.
- With the passphrase lock on, the joint records are encrypted like the
  rest. Erase all data turns the joint account off and removes its local copy
  (the Drive file is kept).

**v0.13.2:** a page a version behind the code (for a few minutes after a deploy) no longer breaks saving. Dialog checks are null-safe. "Couldn't save" now only appears when storing really failed; a screen-refresh problem after a good save says so and keeps the change. `index.html` carries a version stamp, and a mismatch shows a "Finishing an update — tap to reload" bar.

**v0.13.1:** new institutions Monzo Flex (navy + coral stripe), Klarna (pink, dark text via new `ink` field) and Very (placeholder charcoal, no official hex found). Colours live in `src/lib/institutions.js`. Wealthify deliberately not added: market-valued, needs a balance-snapshot model, not transactions.

**New in v0.13.0 — ticket purchases** (spec: Project doc `claude/ticket-purchases-spec.md`)
- **⚙ → Ticket purchases → Show ticket purchases from the ticket tracker.**
  Pick the card (Barclaycard), the envelope the money is ring-fenced from
  (Transport · Monzo pots), the ring-fence account (Safe keeping), where it
  goes back to (Current Account), and **Start from** (the day you switch it
  on; tickets bought before it are left out). Save reads the tracker's file
  straight away. Needs Drive sync on.
- Each ticket in the tracker's `transport-estimates.json` appears on the card
  on its purchase day, with the same amount moved Transport → Safe keeping
  the same day (🎟). Forecasts are faded and simply move when the tracker's
  plan changes. They count in the card's projected statement payment.
- **Bought — tap to confirm** (amber): the tracker says you've bought it.
  Tap → check the date/price (and This/Next statement near a statement
  date) → **Confirm** adds the card spend and its ring-fence. Forecasts can't
  be confirmed — record the purchase in the tracker first.
- **Red rows** need action: **Overdue** (a forecast purchase date passed and
  the tracker hasn't recorded it — shown on today's date until it does) and
  **No longer in the ticket tracker** (a confirmed ticket whose id has gone
  from the file — delete it and confirm the new one).
- **Ring-fence it** tick box on any spend on the card (e.g. parking): makes
  the Transport → Safe keeping transfer too, which follows the spend when
  you edit it, and goes when you delete it or untick the box.
- **Ring-fenced money back** (🔒): one projected transfer Safe keeping →
  Current Account per statement, the calendar day before the card's payment
  date, adding up everything ring-fenced on that statement. Tap to see what's
  in it and confirm.

**New in v0.12.0 — envelopes (Monzo pots)**
- **Account… → Envelopes → Split this account into envelopes (pots).** Add
  the envelopes (Maintenance, Health, Transport, Home Insurance…) with each
  one's share on the account's opening date. What isn't in an envelope is
  **Unallocated**, so the envelopes always add up to the account.
- **Entries made before envelopes were on start as Unallocated** — nothing
  is lost. The phone banner's amber chip and the grid header say how many are
  waiting; tap **Unallocated** to list them and pick each one's envelope.
- **Entry form:** an **Envelope** drop-down (one envelope, *Unallocated —
  choose later*, or **Split between envelopes…**). Split shows a box per
  envelope with what's left to assign, and **Split evenly (interest)** —
  whole pence, the spare pennies to the first envelopes (£1.95 → 49p, 49p,
  49p, 48p). It also appears when adding a transfer *from* the current
  account *to* the envelope account (the Monzo side gets the envelopes).
  Picking a previous description fills in the envelope it used last time.
- **Move between envelopes** (Envelopes view): moves money inside the
  account; the account's balance doesn't change.
- **Envelopes view** (grid: click the envelope box under the header; phone:
  the chips): each envelope today and at month end; click one for its own
  entries with a running balance, like a column of the pots spreadsheet.
- **Recurring items** take an envelope too (e.g. Train fare/Parking →
  Transport); projected and confirmed entries land in it. An amount that
  changes each month (ticket tracker, statement balance) can go in one
  envelope only. A split recurring item whose amount is changed for one
  month leaves that month Unallocated rather than guessing.
- Rename envelopes freely (entries point at an id, not the name). An
  envelope with entries can be **hidden**, not removed.
- Rows are tagged with their envelope (grid and phone); an even split across
  all envelopes reads "All envelopes".

**New in v0.11.0 — amounts from the ticket tracker**
- The ticket tracker publishes its "Set aside on payday" figure for the
  current pay period and the next 12 as one file in Drive,
  `transport-estimates.json` (contract: `claude/transport-estimates-spec.md`
  in the Project — the tracker side is built in the tracker's own Project).
- A recurring item's editor has **Take the amount from the ticket tracker**
  (Train fare/Parking). Each projected month then uses the tracker's total for
  the pay period starting that month — matched by month, so December's early
  pay or a bank-holiday difference doesn't matter. The amount typed in is
  used only for a month the tracker has no figure for.
- Projected rows say **projected · ticket tracker** or **projected · estimate
  (no tracker figure)**. Tapping one shows the breakdown (tickets + parking
  days) and whether it's locked in on payday or still a projection.
  Confirming is still your tap; a confirmed entry never changes afterwards.
  "Save for this month only", Skip and Undo work as before.
- The file is read after a sync (at most every 5 minutes; **⚙ → Ticket
  tracker → Check now** any time). It needs Drive sync on. Only a device whose
  ledger has an item using it ever looks for the file.
- The figures are kept on this device only (encrypted with the lock on) —
  never in the ledger or the Drive file — so offline still works. A missing or
  bad file keeps the last good figures and says why in ⚙. A newer format
  version than this app reads is refused rather than guessed at.

**New in v0.10.0 — passphrase lock (for computers others can use)**
- **Off unless you turn it on, and only for the device you turn it on in.**
  Phones carry on as before (the phone's own fingerprint lock is the guard
  there). It never syncs and Drive is not encrypted.
- **⚙ → Passphrase lock → Turn on…**: choose a passphrase (8+ characters; a
  few unrelated words work well) and how long without use before it locks
  itself (5 / 15 / 30 / 60 minutes, default 15).
- With it on, everything the app keeps in this browser is **encrypted** — the
  ledger, the last-synced copy, sync details, the bank-holiday list, and the
  Google sign-in token (moved out of localStorage). The browser's built-in
  Web Crypto does it: PBKDF2-SHA256 with 600,000 rounds turns the passphrase
  into a key that unlocks a random AES-256-GCM data key. Without the
  passphrase the stored data can't be read, developer tools included.
- The app opens on a **lock screen**. It locks again after the chosen time
  without use, from the padlock in the top bar (desktop widths) or **⚙ → Lock
  now**. Locking finishes any saves, syncs if signed in, then reloads the page
  so nothing is left in memory. Closing the browser locks it too.
- **Change passphrase…** and **Turn off…** ask for the current passphrase.
  Turning off saves the data unencrypted again.
- **Forgot your passphrase?** on the lock screen deletes this device's data
  (it can't be opened without the passphrase) and removes the lock. Drive and
  its backups aren't touched: reconnect Drive to load everything back. Only
  changes made here that hadn't synced are lost.
- Not covered: what's on screen while it's unlocked (hence the auto-lock),
  exports you download (plain JSON — delete them from Downloads), and anything
  watching the screen or keyboard on a managed work laptop.

**New in v0.9.0 — automatic backups**
- With Drive sync on, once a day — just before that day's first save to Drive —
  Drive copies `personal.json` into `My Drive/Finance/backups/` as
  `personal-YYYY-MM-DD.json`. So each backup is the data as it stood BEFORE that
  day's changes. Whichever device saves first that day makes it; Drive does the
  copy itself (nothing downloaded). Days with no changes get no backup.
- Kept: the **30 most recent** daily backups, plus the **first backup of each
  month for 12 months**. Older ones are deleted when the next backup is made.
- **⚙ → Automatic backups → Backups…** lists them (newest first, the monthly
  ones tagged). Pick one to compare it with now — each account's balance today
  and the number of entries, differences in bold — then **Restore this backup**.
- Restoring first syncs, then saves a copy of the current data as
  `personal-YYYY-MM-DD-before-restore-HHMM.json` (kept 30 days, listed at the
  top, so a restore can itself be undone), then replaces the data here and on
  Drive. The other device follows on its next sync; anything it hadn't synced
  yet is merged back on top. If the safety copy can't be made, nothing is restored.
- A backup problem never stops a sync: ⚙ shows it, and it's retried with the
  next change. Manual export/import is still there.

**Also new in v0.9.0**
- Header reads **Personal Finance**, with the running version underneath. The
  TEST badge is gone; ⚙'s "Test data" section is now **This device** (entry count
  and *Erase all data on this device*).
- **Recurring items:** an item with an end date moves to an **Expired** section
  at the bottom once its last payment is confirmed (or skipped). An item whose
  end date has passed but whose last payment isn't confirmed stays in the main
  list, marked "last payment not confirmed yet".

**New in v0.8.0 — reconciling**
- **Reconcile** any account: the **✓** button in a grid column header, or
  **Reconcile…** on the phone's account banner (also from a card's statement
  dialog). Tick each line you can see on the bank's statement.
- **Cards with statement dates** reconcile one **statement** at a time (the
  latest one produced is chosen first). **Other accounts** reconcile up to a
  **closing date** (today first), listing the month up to it.
- Type in the bank's figure (a card's amount owed, or the closing balance —
  minus sign if overdrawn). The screen shows the app's figure, the ticked
  total and the **difference**, which reaches **✓ Balanced** at £0.00.
  Nothing is ticked for you. The typed figure isn't saved.
- Entries left unticked from an earlier period are listed too ("earlier, not
  ticked yet"), so a line that turns up on a later statement isn't lost.
  *Hide ticked* tidies the list.
- Ticks sync like any edit. Ticked entries show **✓** in the grid and the
  phone list. Changing a ticked entry's amount, date, account or statement
  asks first and then unticks it (a new description doesn't); a transfer's
  other leg is unticked too when the change carries over to it.
- Also: grid column headers now line up (bars, names and balances level even
  when a card has an extra statement line), and the recurring items page has
  **+ Add** at the top.

**New in v0.7.1 — every N days**
- *Repeats* has a new choice, **Every so many days** (31 to 366), for things
  billed on a fixed number of days rather than a calendar date — e.g. a 90-day
  subscription. *From* is the date of the first payment; it counts on from
  there (15 Oct 2026 → 13 Jan → 13 Apr → 12 Jul 2027 …), so it drifts through
  the month as real 90-day billing does. The day-of-month box is hidden.
- The minimum is 31 because each payment is still filed under the month it
  falls in (so a month can't hold two). Weekly/fortnightly would need a
  different design — not built.
- The weekend/bank-holiday rule, an end date, "(x of y)" numbering and a
  different last payment all work as before.
- To switch an existing item (e.g. one set up as every 3 months), edit it and
  pick *Every so many days*; months already confirmed stay as they are.

**New in v0.7.0 — card statements**
- **Card settings** (card → *Account…*): *Statement on working day no.* and
  *Payment due, days after*. Barclaycard is **13** and **25**: the statement is
  produced on the 13th working day (weekends and bank holidays skipped) and the
  payment is due 25 days later, moved to the next working day. This matches
  the real statements (17 Jun → 13 Jul, 17 Jul → 11 Aug, 19 Aug → 14 Sep,
  17 Sep → 12 Oct). Leave the first box blank for no statements (Nationwide for
  now).
- **Statement rows** appear in the card's column on each statement date,
  showing what's owed on that statement and when the payment is due.
  Future ones say "estimate". Tap one (phone) or click it (grid) to open the
  statement. In the grid the whole statement row is tinted with a dimmed
  shade of the card's colour and its text is in capitals, like the phone
  list. A line across the grid marks the start of each calendar month.
- **What's owed is worked out from your entries**, never typed in. It is the
  amount owed at the opening date, plus every entry on that statement or an
  earlier one, less payments and refunds. If the real statement differs, an
  entry is missing or on the wrong statement.
- **Which statement an entry is on:** by default, the first statement on or
  after its date, so a spend made on the statement day is on that statement.
  When the bank puts it on the next one, there are two ways to move it:
  - In the **statement** view, each entry within 3 days of the statement date
    has a *This / Next* switch.
  - In the **entry form**, the same choice appears whenever the date is within
    3 days of a statement date. On the statement day itself it is flagged as
    such.

  Moved entries are tagged "⤵ on the 18 Nov statement". On the statement day,
  the row order is: entries on the statement, then the statement row, then
  entries carried to the next one.
- **Paying the statement:** in a recurring *Transfer* to a card that has
  statements, tick *Pay the statement balance on its due date*. The date then
  comes from the statement and the amount is the statement balance. Repeat
  rules, day and weekend rule don't apply. The payment in month M pays the
  statement from month M−1. Each later statement counts the payments projected
  before it.
- **Paying less one month:** open that month's payment, change the amount,
  then tap *Save for this month only*. Whatever isn't paid stays on the card
  and shows up on the next statement and the next payment. *Confirm* records
  the amount actually taken.
- **The payment before your records start** (12 Oct pays the 17 Sep
  statement) can't be worked out, so it uses the item's *Estimate*. Put the
  real figure in as a one-off for that month.
- **Card header (phone banner / grid header):** the next payment, and the
  next statement's balance so far. Tap it to open that statement.
- Turning *Pay the statement balance* on for an existing card-payment item
  keeps its confirmed months, because months are keyed by the month the
  payment is made.

**New in v0.6.0**
- **Phone list runs oldest → newest**, like the grid: Brought forward at the
  top, future entries at the bottom, *Show 3 more months* at the very end. It
  opens (and opens each account tab) at today's first entry — or, if nothing
  is dated today, the latest day before it. Saves and syncs leave the scroll
  where it is.
- **Different last payment:** an item with an end date can have a *Last
  payment* amount. It applies to the final payment actually due (if that
  month is skipped, it moves to the one before). A one-off change to that
  month still wins.
- **"(x of y)" numbering** on every item with an end date (any frequency), on
  projected and confirmed entries, phone and grid. *First payment no.* sets
  where counting starts — e.g. 2 when payment 1 was made before the series
  was set up, so 12 more payments show as 2 of 13 … 13 of 13. A skipped month
  takes no number and the rest close up, so the total drops (skip one of 12 →
  the last is "11 of 11"); move the end date out if the lender extends the
  term. Numbers are worked out live, never stored — fix the numbering later
  and confirmed entries follow; delete the series and they lose the number.

### Recurring items

- **Set up:** ⚙ → *Manage recurring items* → *+ Add*. Description; money out /
  money in / transfer (a card payment is a transfer from the current account
  to the card); account(s); amount; monthly / every N months / yearly; day of
  the month (29–31 use the last day of shorter months); from date; optional
  to date (inclusive — last entry on or before it; blank = no end); and what
  happens on a weekend or bank holiday: leave it / working day before
  (salary) / next working day (direct debits). The editor previews the next
  three dates. Every-N-months and yearly items repeat counting from the from
  date's month.
- **Projected entries** show in the phone list and the grid, faded with ↻.
  One whose date has arrived without being confirmed turns **amber**.
- **Tap one** to: *Confirm* (adjust amount/date first — it becomes a real
  entry), *Skip this month* (stays visible, struck through, counts for
  nothing; tap again to un-skip), *Save for this month only* (e.g. December
  salary paid early), or *Edit series…* (changes every month not yet
  confirmed). Deleting a confirmed entry puts the projection back.
- **Balances:** the bold figure (today) counts confirmed entries only; the
  "at end of month" figure includes projected ones, overdue included.
- **How far ahead:** 3 months each time the app opens; *Show 3 more months*
  goes up to 12, per device, not saved.
- **Bank holidays:** England & Wales list from gov.uk, refreshed weekly and
  kept on the device; a built-in list (2025–2027) covers first run/offline.
- **Stored:** only the rules, skips/one-offs (in `scheduledItems`) and
  confirmed entries. Projections are derived on display, so devices can't
  duplicate them. A confirmed entry's id is built from item + month, so two
  devices confirming the same month merge into one (or one clash if they
  differ).

### Drive sync (v0.4)

### Drive sync

- **Turn on:** ⚙ → *Connect Google Drive* (once per device). The first device
  creates `My Drive/Finance/personal.json`; other devices join it. A device
  that already has data is **combined** with Drive's copy, not overwritten.
- **Working copy stays local.** Every edit saves on the device instantly and
  works offline; Drive is where devices meet.
- **When it syncs:** on opening the app, on returning to it, ~4 s after each
  edit, and on leaving it — *while Google's sign-in is valid* (~1 hour).
- **After the hour:** the cloud chip at the top says **Tap to sync**. One tap
  opens Google's window briefly (it closes itself) and syncs. The app never
  opens Google's window without a tap — on an installed Android app a no-tap
  attempt just flashes and fails (`popup_closed`), as seen in the ticket tracker.
- **Clashes:** if the same entry was changed differently on two devices
  between syncs, a dialog asks which to keep (both legs of a linked transfer
  are decided together). Everything else is combined automatically.
- **Lost-save protection:** Drive's API has no "save only if unchanged", so
  two devices saving in the same second could overwrite each other. Each save
  is stamped with a write id + history; a device whose save was overwritten
  notices on its next sync and merges its changes back in. Covered by a
  randomised two-device stress test.
- **Privacy:** scope is `drive.file` — the app can only see files it created,
  nothing else in your Drive. No server is involved; tokens stay on the device.
  Google's sign-in script is only loaded when sync is on (or settings is open).
- **Stop syncing here:** ⚙ → *Stop syncing here* — keeps local data, leaves the
  Drive file alone. *Erase all data* switches sync off first, so it can never
  wipe the Drive copy.
- **Recovery:** the Drive file is a normal export (importable by hand), and
  Drive keeps its own version history of it (File → Manage versions).
- **OAuth client:** reuses the ticket tracker's client ID (same
  `*.github.io` origin). Disconnecting never revokes it, as that would also
  revoke the ticket tracker's access.

### Still from earlier versions

- **Phone (list view):** account tabs, balance today + end of month, entries
  by day with running balance, **+** to add.
- **Desktop (grid view):** spreadsheet layout, balance today + end of the
  month in view; click a cell to add, a value to edit.
- **Entries:** Debit / Credit / Note; autocomplete; linked transfers.
- **Export/import** remains as a manual backup.

## Deploying (GitHub web UI)

Upload the whole folder contents to the repo root (keep the `src/` and
`icons/` folders), then enable Pages. When you change files, bump the version
in all four places — `VERSION` in `sw.js`, `APP_VERSION` in `src/app.js`,
`package.json`, and `<meta name="app-version">` in `index.html`
(`page-tests.mjs` checks they match) — the service worker is
network-first, so an online reload always gets new files; the version bump
just clears the old offline cache.

## Code layout

- `index.html`, `styles.css`, `manifest.webmanifest`, `sw.js`, `icons/`
- `src/app.js` — all UI (list view, grid view, dialogs, settings, export/import)
- `src/store.js` — IndexedDB load/save (ledger, meta, sync state); encrypts every record while the passphrase lock is on (v0.10)
- `src/lib/vault.js` — passphrase lock: key derivation, key wrapping, value encryption (v0.10)
- `src/lib/tracker-estimates.js` — the ticket tracker's published figures: file checks, lookup by month, reading from Drive (v0.11); the ticket list (v0.13)
- `src/lib/joint.js` — joint account (v0.14): its own ledger; combine personal + joint for display, split every change back to the file that owns it, refuse anything that would link the two
- `src/lib/picker.js` — v0.16.2 Google's full-page file picker: its address, reading its answer, and why a picked file can't be joined
- `src/lib/limits.js` — v0.14 overdraft/credit limits: which line a balance has crossed, problems over a date range, which ones a change creates, the loan transfer-out block
- `src/lib/links.js` — v0.16.0 linked transfers across personal.json and joint.json: making, matching, carrying changes over, and linking older entries
- `src/lib/cover.js` — v0.15.33 “For sad bank”: when, how much and from where to cover a dip, and increasing a transfer that's still to come
- `src/lib/shared-auth.js` — one Google sign-in request shared by the personal and joint sync engines (v0.14)
- `src/lib/tickets.js` — ticket purchases: settings, projected tickets, confirm, ring-fence, money back before the card payment (v0.13)
- `src/google-auth.js` — Google sign-in (GIS token client; tap-only)
- `src/drive.js` — Drive REST adapter (find/create folder+file, download, save)
- `src/lib/sync-engine.js` — sync orchestration (push / pull / merge / clashes / lost-save recovery)
- `src/lib/sync-core.js` — pure merge prep, clash grouping, repair
- `src/models/schema.js` — data model (schema v2: integer pence, derived balances)
- `src/lib/ops.js` — pure ledger operations (accounts, transactions, transfers, balances)
- `src/lib/schedule.js` — recurring items: dates, projections, confirm/skip/one-off, series edits
- `src/lib/statements.js` — card statements: dates, due dates, which statement an entry is on, amount owed, statement rows (v0.7)
- `src/lib/reconcile.js` — reconciling: ticks, the period's entries, ticked total and difference (v0.8)
- `src/lib/workdays.js` — weekends, bank holidays (gov.uk + built-in), working-day shifts, nth working day
- `src/lib/grid.js` — builds the desktop grid rows
- `src/lib/money.js` — pence ⇄ "£1,234.56"
- `src/lib/transfer-file.js` — export/import file format + validation
- `src/lib/institutions.js` — bank colours + accent stripes
- `src/lib/balances.js`, `ledger.js`, `merge.js`, `id.js` — core modules from v0.1

## Key design decisions

- **Integer pence everywhere** (v0.2) — removes the float drift seen in the
  spreadsheets (`1366.0100000000002`). Conversion happens only in `money.js`.
- **Balances are derived, never stored** — an account has an opening balance
  and date; everything else is calculated, so a stored balance can't drift
  from its transactions.
- **Transfers are two linked Transactions** — one balance code path.
- **Same-day credits before debits** for running balances.
- **Direction is from the account's point of view**, matching the
  spreadsheet columns: a card spend is a Debit on the card.

## Not built yet

1. Excel import (SheetJS) — historical data; October 2026 onwards is being kept as entered
3. A statement date that doesn't follow the card's rule one month (no override yet); Nationwide's statement rule
4. Trip Mode, fuzzy search + archive, Export-to-Sheets
5. Joint account: linked transfers between your accounts and the joint account (v0.15.0, design §5); then stage 2, Alison joining (`JOINT-ACCOUNT-PLAN.md`; Cloudflare parked)
7. Draggable grid columns, iOS install hint

## Running tests

```
npm test
```

316 tests (incl. limits and loan accounts, older versions keeping newer fields (compat), joint account split/sync, page/code consistency checks, ticket purchases, envelopes, two-device sync + stress test, recurring items, card statements, reconciling, backups, passphrase lock), plain Node `assert`, no install needed.
Browser tests: `python3 dev/e2e/recurring.py`, `recurring_v06.py`, `statements_v07.py`, `every_days_v071.py`, `reconcile_v08.py`, `backups_v09.py`, `lock_v010.py`, `tracker_v011.py`, `envelopes_v012.py`, `tickets_v013.py`, `stale_page_v0132.py`, `joint_v014.py`, `limits_v014.py`, `summary_v014.py`, `grid_header_v014.py`, `update_check_v0156.py` (and the others in `dev/e2e/`).

**New in v0.14.5** — Recurring item type "Move between envelopes": on an account that uses envelopes, shift a fixed amount from one envelope to another (or from/to Unallocated) every month, e.g. Chase: Bills → Savings on payday. It is projected ahead like any recurring item (tag "Bills → Savings £50.00"), you confirm it (or skip / change one month), and confirming makes the same move note as Move between envelopes… — the account's balance never changes. The weekend/bank-holiday rule is per item. **Update both devices before adding one:** v0.14.4 and older would read it as an ordinary payment out. Tests: `envelope-move-tests.mjs` (16), e2e `envelope_move_v0145.py` (28 checks).

**New in v0.14.4** — Recurring items page: items are grouped by account (soonest payment first in each group), with an "All by date" switch (remembered on each device). The weekend/bank-holiday choices now read "Take it…" for money out, "Expect it…" for money in and "Move it…" for a transfer.
