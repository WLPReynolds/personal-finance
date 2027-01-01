"""v0.15.33 — "Cover it from savings" in the overdraft warning (Wayne, 1 Jan).
Clock Fri 1 Jan 2027. Run: python3 dev/e2e/cover_v01533.py"""
from common import *
from playwright.sync_api import sync_playwright
import datetime

server, URL = start_server(8793)
errors, checks = [], []
ACCOUNTS = [('Current Account', 'current', 'nationwide'), ('Savings', 'savings', 'other'), ('Holiday fund', 'savings', 'monzo'), ('Little pot', 'savings', 'other')]

def check(label, ok, detail=''):
    checks.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + label + (f'  [{detail}]' if detail and not ok else ''))
def device(b, w, h, mobile, scheme='light'):
    ctx = b.new_context(viewport={'width': w, 'height': h}, is_mobile=mobile, has_touch=mobile, color_scheme=scheme)
    ctx.route('https://www.gov.uk/bank-holidays.json', lambda r, q: r.abort())
    ctx.route('https://accounts.google.com/**', lambda r, q: r.abort())
    pg = ctx.new_page()
    pg.on('console', lambda m: m.type == 'error' and 'ERR_' not in m.text and errors.append(m.text))
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.clock.install(time=datetime.datetime(2027, 1, 1, 9, 0, 0))
    pg.goto(URL)
    fill_setup(pg, ['0', '1000', '300', '20'], ACCOUNTS)
    pg.fill('.setup-form input[type=date]', '2026-12-01')
    pg.click('.setup-form button[type=submit]')
    return pg
def spend(pg, amount, desc, date, add):
    pg.locator(add).first.click(); pg.wait_for_selector('#txDialog[open]')
    pg.click('#txDialog .seg-btn[data-value=debit]')
    pg.fill('#txDialog .amount-input', amount)
    pg.fill('#txDialog input[placeholder="e.g. Lottery"]', desc)
    pg.fill('#txDialog input[type=date]', date)
    pg.click('#txDialog button[type=submit]')
def cover(pg):
    pg.click('.msg-cover'); pg.wait_for_selector('#txDialog[open]', state='detached'); pg.wait_for_selector('#msgDialog[open]', state='detached')
def ledger(pg):
    return pg.evaluate("""() => new Promise((res) => { const r = indexedDB.open('finance-tracker', 1);
      r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').get('ledger'); q.onsuccess = () => res(q.result); }; })""")
def sad(pg): return [(t['date'], t['amount']) for t in ledger(pg)['transactions'] if 'sad bank' in t['description'].lower() and t['direction'] == 'credit']
def sheet(pg): pg.wait_for_selector('#msgDialog[open]'); return pg.inner_text('#msgDialog')
def names(pg): return pg.locator('.cover-name').all_text_contents()

try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = device(b, 1280, 850, False); pg.wait_for_selector('table.grid')
        add = '.acc-head >> nth=0 >> .acc-add'
        spend(pg, '42.30', 'Gas bill', '2027-01-10', add)
        t = sheet(pg)
        check('offers £45.00 the day before', 'Moves £45.00 in on Sat' in t and '9 Jan' in t and 'For sad bank' in t, t)
        check('lists only accounts that can spare it, and what each keeps', names(pg) == ['Savings', 'Holiday fund'] and 'leaves £955.00' in t, t)
        pg.screenshot(path=f'{OUT}/v01533-1-grid.png')
        pg.fill('.cover .amount-input', '500')
        check('a bigger amount drops accounts that can’t spare it', names(pg) == ['Savings'])
        pg.fill('.cover .amount-input', '5000')
        check('nobody can: says so, button off', 'No account can spare' in sheet(pg) and pg.is_disabled('.msg-cover'))
        pg.click('#msgDialog button:has-text("Go back")'); pg.wait_for_selector('#msgDialog[open]', state='detached')
        check('Go back: neither the expense nor the transfer saved, form still open', pg.is_visible('#txDialog[open]') and not ledger(pg)['transactions'])
        pg.click('#txDialog button[type=submit]'); sheet(pg); cover(pg)
        pg.wait_for_function('() => document.getElementById("toast").textContent.includes("£45.00 for sad bank")')
        L = ledger(pg)
        check('both saved together, as one linked transfer', len(L['transactions']) == 3 and len(L['transfers']) == 1 and sad(pg) == [('2027-01-09', 4500)], sad(pg))

        spend(pg, '15.00', 'Coffee', '2027-01-10', add)
        t = sheet(pg)
        check('a further spend: increase from £45.00 to £60.00', 'Increases Sad Bank from £45.00 to £60.00' in t, t)
        cover(pg)
        check('still one Sad Bank entry', sad(pg) == [('2027-01-09', 6000)], sad(pg))

        spend(pg, '3.00', 'Paper', '2027-01-01', add)
        t = sheet(pg)
        check('a dip today: brought forward', 'forward from' in t and 'to today' in t, t)
        check('and a separate transfer is the alternative', 'Add a separate transfer today instead' in t, t)
        pg.screenshot(path=f'{OUT}/v01533-2-forward.png')
        pg.check('.cover .check input')
        check('separate: £5.00 today', 'Moves £5.00 in today' in sheet(pg), sheet(pg))
        pg.uncheck('.cover .check input')
        cover(pg)
        check('one entry, now today', len(sad(pg)) == 1 and sad(pg)[0][0] == '2027-01-01', sad(pg))

        n = len(ledger(pg)['transactions'])
        spend(pg, '100.00', 'Shoes', '2027-01-02', add); sheet(pg)
        pg.click('#msgDialog button:has-text("Save anyway")'); pg.wait_for_selector('#txDialog[open]', state='detached')
        check('Save anyway still saves just the expense', len(ledger(pg)['transactions']) == n + 1 and len(sad(pg)) == 1)

        ph = device(b, 375, 740, True, 'dark'); ph.wait_for_selector('#addBtn, .fab, button:has-text("Add")')
        spend(ph, '42.30', 'Gas bill', '2027-01-10', '#addBtn, .fab, button:has-text("Add")')
        sheet(ph)
        box = ph.locator('.msg-cover').bounding_box()
        check('phone: the sheet fits and the button is on screen', box and box['y'] + box['height'] <= 740 and ph.evaluate('() => document.documentElement.scrollWidth <= 375'), box)
        ph.screenshot(path=f'{OUT}/v01533-3-phone.png')
        cover(ph)
        check('phone: saved', sad(ph) == [('2027-01-09', 4500)])
        check('no errors', not errors, errors)
        b.close()
finally:
    server.terminate()
print(f'{sum(checks)}/{len(checks)} checks passed')
sys.exit(0 if all(checks) else 1)
