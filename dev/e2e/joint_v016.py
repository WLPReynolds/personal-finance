"""v0.16.0 — linked transfers with the joint account, for TWO people: Wayne
(desktop, plus a phone of his own) and Alison (phone). Each has their own Drive
and personal file; joint.json is the same file in both.
Linking, "Link transfers", a shared recurring payment, names, a correction
carried across, a mismatch put right, either person confirming, deleting one
half, moving the joint column. Clock 10 Jan 2027.
Run: python3 dev/e2e/joint_v016.py"""
import common
from common import *
from playwright.sync_api import sync_playwright
import datetime

server, URL = start_server(8782)
errors, checks = [], []
wayne_drive, alison_drive = common.drive, {}

def check(label, ok, detail=''):
    checks.append((label, bool(ok))); print(('PASS ' if ok else 'FAIL ') + label + (f'  [{detail}]' if detail and not ok else ''))
def handler(which):
    def go(route, request):
        common.drive = which  # one emulator, two people's Drives
        try: handle(route, request)
        finally: common.drive = wayne_drive
    return go
def device(b, which, w, h, mobile, label):
    ctx = b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2 if mobile else 1, is_mobile=mobile, has_touch=mobile)
    ctx.add_init_script(FAKE_AUTH)
    ctx.route('https://www.googleapis.com/**', handler(which))
    ctx.route('https://accounts.google.com/**', lambda r, q: r.abort())
    ctx.route('https://www.gov.uk/bank-holidays.json', lambda r, q: r.abort())
    pg = ctx.new_page()
    pg.on('console', lambda m: m.type == 'error' and 'ERR_' not in m.text and 'accounts.google.com' not in m.text and errors.append(f'{label} console: {m.text}'))
    pg.on('pageerror', lambda e: errors.append(f'{label} pageerror: {e}'))
    pg.clock.install(time=datetime.datetime(2027, 1, 10, 9, 0, 0))
    pg.goto(URL)
    return pg
def ledger_of(which, name):
    return json.loads([f for f in which.values() if not f['folder'] and not f['trashed'] and f['name'] == name][0]['text'])['ledger']
def toast_has(pg, text): pg.wait_for_function('t => { const e = document.getElementById("toast"); return e && !e.hidden && e.textContent.includes(t); }', arg=text, timeout=8000)
def sync(pg):
    """A tap syncs both files, puts your own halves right, then a second sends any of that on."""
    for _ in range(2):
        pg.evaluate('(document.getElementById("toast") || {}).hidden = true')
        pg.click('#syncChip'); toast_has(pg, 'Joint: synced')
def go_on(pg):
    """Accept whatever message boxes come (overdraft, unticking)."""
    for _ in range(3):
        pg.wait_for_timeout(120)
        if pg.is_visible('#msgDialog[open]'): pg.click('#msgDialog .msg-ok')
def acc_id(pg, name): return pg.evaluate('n => [...document.querySelectorAll(".acc-head")].find(e => e.querySelector(".acc-name").textContent === n)?.dataset.accHead', name)
def open_new(pg, acc):
    if pg.locator('table.grid').count(): pg.click(f'.acc-head[data-acc-head="{acc_id(pg, acc)}"] .acc-add')
    else: pg.click(f'.tab:has-text("{acc}")'); pg.click('#fab')
    pg.wait_for_selector('#txDialog[open]')
def add(pg, acc, kind, amount, desc, date, other=None):
    open_new(pg, acc)
    pg.click(f'#txDialog .seg-btn[data-value={kind}]')
    pg.fill('#txDialog .amount-input', amount); pg.fill('#txDialog input[placeholder="e.g. Lottery"]', desc); pg.fill('#txDialog input[type=date]', date)
    if other: pg.select_option('#txDialog select', label=other)
    pg.click('#txDialog button[type=submit]'); go_on(pg); pg.wait_for_selector('#txDialog[open]', state='detached')
def recurring(pg, kind, acc, desc, amount, to=None, start='2027-01-01'):
    ed = '#recurringEditDialog'
    open_settings(pg, ''); pg.click('#settingsDialog .settings-item[data-page=recurring]'); pg.wait_for_selector('#recurringDialog[open]')
    pg.click('#recurringDialog button:has-text("+ Add") >> nth=0'); pg.wait_for_selector(f'{ed}[open]')
    pg.click(f'{ed} .seg-btn[data-value={kind}]')
    pg.fill(f'{ed} input[placeholder="e.g. Netflix"]', desc)
    pg.select_option(f'{ed} select >> nth=0', label=acc)
    if to: pg.select_option(f'{ed} select >> nth=1', label=to)
    pg.fill(f'{ed} .amount-input >> nth=0', amount); pg.fill(f'{ed} input[placeholder="1–31"]', '5')
    pg.fill(f'{ed} input[type=date] >> nth=0', start)
    pg.click(f'{ed} button[type=submit]'); go_on(pg); pg.wait_for_selector(f'{ed}[open]', state='detached')
    pg.evaluate('() => document.querySelectorAll("dialog[open]").forEach(d => d.close())')
def row(pg, text): return pg.locator('table.grid tbody tr, .feed .entry').filter(has_text=text)
def open_row(pg, text, nth=0):
    r = row(pg, text).nth(nth)
    (r.locator('.c-desc') if r.locator('.c-desc').count() else r).click(); pg.wait_for_selector('#txDialog[open]')
def connect(pg):
    open_settings(pg); settings_click(pg, '#settingsDialog button:has-text("Connect Google Drive")')
    pg.wait_for_function('() => /Synced/.test(document.getElementById("syncChip").textContent)', timeout=8000)
def joint_on(pg):
    open_settings(pg); settings_click(pg, '#settingsDialog .joint-section button:has-text("Turn on")')
def set_name(pg, name):
    open_settings(pg, 'joint'); pg.fill('#settingsDialog .joint-name input', name); pg.click('#settingsDialog .joint-name button'); toast_has(pg, 'Name saved'); close_settings(pg)

try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        desk = device(b, wayne_drive, 1440, 900, False, 'desk')
        fill_setup(desk, ['3600', '6', '1000']); desk.fill('.setup-form input[type=date]', '2026-10-01')
        desk.click('.setup-form button[type=submit]'); desk.wait_for_selector('table.grid')
        connect(desk); joint_on(desk)
        desk.wait_for_selector('#settingsDialog .joint-setup', timeout=8000)
        desk.fill('#settingsDialog .joint-setup .amount-input', '1000.00'); desk.click('#settingsDialog .joint-setup button[type=submit]')
        toast_has(desk, 'Joint account added'); close_settings(desk)

        # ---- entries typed as two halves, as Wayne has done since October, then linked
        add(desk, 'Current Account', 'debit', '500', 'To bills account', '2026-12-05')
        add(desk, 'Joint account', 'credit', '500', 'From W', '2026-12-07')
        recurring(desk, 'out', 'Current Account', 'To bills monthly', '500')
        recurring(desk, 'in', 'Joint account', 'Bills from W', '500')
        sync(desk); set_name(desk, 'Wayne')
        open_settings(desk, 'joint')
        offer = desk.text_content('#settingsDialog .link-offer')
        check('Settings says what could be linked', '1 transfer and 1 recurring payment' in offer, offer)
        desk.click('#settingsDialog .link-offer button'); desk.wait_for_selector('#linkDialog[open]')
        desk.screenshot(path=f'{OUT}/v016-1-link-dialog.png')
        buttons = desk.eval_on_selector_all('#linkDialog .link-card button', 'e => e.map(x => x.textContent)')
        check('differing days: the joint account’s first, then yours', len(buttons) == 3 and 'Joint account' in buttons[0] and 'Current Account' in buttons[1], buttons)
        desk.click('#linkDialog .link-card button >> nth=0'); go_on(desk)
        desk.wait_for_selector('#linkDialog select')
        check('then the recurring payment, matched to the joint one', 'Bills from W' in desk.text_content('#linkDialog select'))
        desk.screenshot(path=f'{OUT}/v016-2-share-recurring.png')
        desk.click('#linkDialog button:has-text("Share it")'); desk.wait_for_selector('#msgDialog[open]'); go_on(desk)
        desk.wait_for_function('() => document.querySelector("#linkDialog").textContent.includes("Nothing left")')
        desk.evaluate('() => document.querySelectorAll("dialog[open]").forEach(d => d.close())')
        check('the linked pair is one row', row(desk, 'To bills account').count() == 1 and row(desk, 'From W').count() == 0)

        # ---- a new transfer straight into the joint account
        add(desk, 'Current Account', 'debit', '20', 'Top-up', '2027-01-08', 'Joint account')
        check('a new transfer to the joint account is one row', row(desk, 'Top-up').count() == 1)
        sync(desk)
        P, J = ledger_of(wayne_drive, 'personal.json'), ledger_of(wayne_drive, 'joint.json')
        check('stored as a plain half in each file', [t['transferId'] for t in P['transactions'] + J['transactions']] == [None] * 4 and 'xlnk:' not in json.dumps([P, J]))
        items = [r for r in P['scheduledItems'] + J['scheduledItems'] if r['recordType'] == 'recurring']
        check('one recurring item left, in the joint file, with both sides projected', len(items) == 1 and items[0] in J['scheduledItems'] and row(desk, 'To bills monthly').first.locator('.cell').evaluate_all('e => e.filter(x => x.textContent.trim()).length') == 2, items)
        desk.screenshot(path=f'{OUT}/v016-3-grid.png')

        # ---- Alison joins (her own Drive; joint.json is the same file)
        for k, f in wayne_drive.items():
            if f['name'] in ('Finance Joint', 'joint.json'): alison_drive[k] = f
        ali = device(b, alison_drive, 375, 760, True, 'alison')
        fill_setup(ali, ['2000'], [('Alison current', 'current', 'other')]); ali.fill('.setup-form input[type=date]', '2026-10-01')
        ali.click('.setup-form button[type=submit]'); ali.wait_for_selector('.feed')
        connect(ali); joint_on(ali); toast_has(ali, 'Joint account on'); close_settings(ali)
        set_name(ali, 'Alison')
        ali.click('.tab:has-text("Joint account")')
        check('she sees Wayne’s payments by name, past and projected', row(ali, 'from Wayne').count() >= 3 and row(ali, 'missing').count() == 0, ali.text_content('.feed'))
        check('and none of Wayne’s own accounts', 'Current Account' not in ali.text_content('.list-view'))

        # ---- her £150, corrected to £149.37 on Wayne's side, follows on her account
        add(ali, 'Alison current', 'debit', '150', 'My share', '2027-01-06', 'Joint account'); sync(ali)
        sync(desk)
        check('Wayne sees it “from Alison”', 'from Alison' in row(desk, 'My share').first.text_content())
        open_row(desk, 'My share')
        desk.fill('#txDialog .amount-input', '149.37'); desk.click('#txDialog button[type=submit]'); go_on(desk); sync(desk)
        sync(ali); ali.click('.tab:has-text("Alison current")')
        t = row(ali, 'My share').first.text_content()
        check('her half follows, with a note on the row', '£149.37' in t and 'updated to £149.37 to match Joint account' in t, t)
        ali.screenshot(path=f'{OUT}/v016-4-alison-updated.png')

        # ---- she has ticked hers: nothing changes silently
        ali.evaluate('() => window.scrollTo(0, 0)')
        ali.locator('button:has-text("Reconcile")').first.click(); ali.wait_for_selector('#reconcileDialog[open]')
        ali.locator('#reconcileDialog .recon-row', has_text='My share').locator('input').check(); ali.wait_for_timeout(200)
        ali.evaluate('() => document.querySelectorAll("dialog[open]").forEach(d => d.close())'); sync(ali)
        open_row(desk, 'My share'); desk.fill('#txDialog .amount-input', '148'); desk.click('#txDialog button[type=submit]'); go_on(desk); sync(desk)
        sync(ali); ali.click('.tab:has-text("Alison current")')
        t = row(ali, 'My share').first.text_content()
        check('ticked: kept at £149.37 and marked as not matching', '£149.37' in t and 'don’t match' in t, t)
        open_row(ali, 'My share'); ali.screenshot(path=f'{OUT}/v016-5-mismatch.png')
        pick = ali.eval_on_selector_all('#txDialog .link-panel button', 'e => e.map(x => [x.textContent, x.className])')
        check('the joint figure is the highlighted choice', pick[0] == ['Use £148.00 (Joint account’s figure)', 'btn-primary'] and pick[1][1] == 'btn-secondary', pick)
        ali.click('#txDialog .link-panel .btn-primary'); ali.wait_for_selector('#msgDialog[open]')
        check('it says the tick will go', 'reconciled' in ali.text_content('#msgDialog')); go_on(ali)
        ali.wait_for_selector('#txDialog[open]', state='detached')
        check('halves match again', '£148.00' in row(ali, 'My share').first.text_content() and 'match' not in row(ali, 'My share').first.text_content()); sync(ali)

        # ---- her monthly payment; Wayne confirms it; her half arrives
        recurring(ali, 'transfer', 'Alison current', 'Alison monthly', '300', 'Joint account'); sync(ali)
        sync(desk); desk_rows = row(desk, 'Alison monthly')
        check('Wayne’s joint forecast has her payments', desk_rows.count() >= 3 and 'from Alison' in desk_rows.first.text_content())
        open_row(desk, 'Alison monthly'); check('either can confirm it', 'Either of you can confirm' in desk.text_content('#txDialog'))
        desk.click('#txDialog button:has-text("Confirm")'); go_on(desk); desk.wait_for_selector('#txDialog[open]', state='detached'); sync(desk)
        sync(ali); ali.click('.tab:has-text("Alison current")')
        t = row(ali, 'Alison monthly').first.text_content()
        check('her half was added, and says why', 'added from Joint account' in t, t)
        AP = ledger_of(alison_drive, 'personal.json')
        check('and it reached her Drive', any(x['description'] == 'Alison monthly' for x in AP['transactions']))

        # ---- deleting one half
        open_row(desk, 'Top-up'); desk.click('#txDialog .btn-danger'); desk.wait_for_selector('#msgDialog[open]')
        check('delete offers the other half, ticked', desk.is_checked('#msgDialog .del-both')); desk.screenshot(path=f'{OUT}/v016-6-delete.png')
        go_on(desk); check('both halves gone', row(desk, 'Top-up').count() == 0)
        open_row(desk, 'My share'); desk.click('#txDialog .btn-danger'); desk.wait_for_selector('#msgDialog[open]')
        check('her entry: says her own half stays', 'Alison’s own half stays' in desk.text_content('#msgDialog')); go_on(desk); sync(desk); sync(ali)
        t = row(ali, 'My share').first.text_content(); check('on her phone it’s marked as missing', 'Joint account half missing' in t, t)
        open_row(ali, 'My share'); ali.click('#txDialog .link-panel button'); go_on(ali); ali.wait_for_selector('#txDialog[open]', state='detached')
        check('and can be put back', 'missing' not in row(ali, 'My share').first.text_content())

        # ---- the joint column moves, on this device only
        open_settings(desk, 'accounts'); desk.locator('#settingsDialog .acc-list li', has_text='Joint account').locator('[aria-label="Move down"]').click(); desk.wait_for_timeout(200)
        close_settings(desk)
        heads = lambda pg: pg.eval_on_selector_all('.acc-head .acc-name', 'e => e.map(x => x.textContent)')
        check('joint column moved one along', heads(desk) == ['Current Account', 'Joint account', 'Nationwide', 'Barclaycard'], heads(desk))
        sync(desk); desk.reload(); desk.wait_for_selector('table.grid'); check('it stays there', heads(desk)[1] == 'Joint account', heads(desk))

        # ---- Wayne's phone: the same data, nothing to put right
        phone = device(b, wayne_drive, 375, 760, True, 'phone')
        phone.wait_for_selector('.setup-form'); connect(phone); joint_on(phone); toast_has(phone, 'Joint account on'); close_settings(phone)
        before = [f['version'] for f in wayne_drive.values()]
        sync(phone); phone.click('.tab:has-text("Current Account")')
        check('his phone: linked rows, no tags to deal with', '→ Joint account' in row(phone, 'To bills account').first.text_content() and phone.locator('.link-tag.off').count() == 0)
        check('his phone keeps its own order, and wrote nothing', phone.eval_on_selector_all('.tab-name', 'e => e.map(x => x.textContent)')[1] == 'Joint account' and before == [f['version'] for f in wayne_drive.values()])
        phone.screenshot(path=f'{OUT}/v016-7-phone.png')
        b.close()
finally:
    server.terminate()
print('\nerrors:', errors or 'none')
print(f'{sum(ok for _, ok in checks)}/{len(checks)} checks passed')
sys.exit(0 if not errors and all(ok for _, ok in checks) else 1)
