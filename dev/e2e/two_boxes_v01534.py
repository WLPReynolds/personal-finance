"""v0.15.34 — two message boxes in a row (Wayne, 1 Jan): deleting an entry that
then triggers the overdraft warning never went through, because the second box
took the first one's 'close' event as "Go back".
Clock Fri 1 Jan 2027. Run: python3 dev/e2e/two_boxes_v01534.py"""
from common import *
from playwright.sync_api import sync_playwright
import datetime

server, URL = start_server(8794)
errors, checks = [], []
def check(label, ok, detail=''):
    checks.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + label + (f'  [{detail}]' if detail and not ok else ''))
def descs(pg):
    return pg.evaluate("""() => new Promise((res) => { const r = indexedDB.open('finance-tracker', 1);
      r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').get('ledger'); q.onsuccess = () => res(q.result.transactions.map((t) => t.description)); }; })""")
def add(pg, amount, desc, kind, other=None):
    pg.locator('.acc-head >> nth=0 >> .acc-add').click(); pg.wait_for_selector('#txDialog[open]')
    pg.click(f'#txDialog .seg-btn[data-value={kind}]')
    pg.fill('#txDialog .amount-input', amount)
    pg.fill('#txDialog input[placeholder="e.g. Lottery"]', desc)
    if other: pg.locator(f'#txDialog select:has(option:text-is("{other}"))').first.select_option(label=other)
    pg.click('#txDialog button[type=submit]'); pg.wait_for_selector('#txDialog[open]', state='detached')
def box(pg, title): pg.wait_for_selector(f'#msgDialog[open] .msg-title:text-is("{title}")')
def delete(pg, desc):
    """Open the entry, tap Delete and say yes; leaves the overdraft warning showing."""
    if not pg.is_visible('#txDialog[open]'): pg.locator(f'text={desc}').first.click(); pg.wait_for_selector('#txDialog[open]')
    pg.click('#txDialog .btn-danger'); box(pg, 'Delete entry')
    pg.click('#msgDialog .msg-danger'); box(pg, 'Heads up')

try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={'width': 1280, 'height': 850})
        ctx.route('https://www.gov.uk/bank-holidays.json', lambda r, q: r.abort())
        pg = ctx.new_page(); pg.set_default_timeout(6000)
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.clock.install(time=datetime.datetime(2027, 1, 1, 9, 0, 0)); pg.goto(URL)
        fill_setup(pg, ['0', '1000'], [('Current', 'current', 'other'), ('Savings', 'savings', 'other')])
        pg.fill('.setup-form input[type=date]', '2026-12-01')
        pg.click('.setup-form button[type=submit]'); pg.wait_for_selector('table.grid')
        add(pg, '45', 'For sad bank', 'credit', 'Savings')
        add(pg, '42.30', 'Gas', 'debit')

        delete(pg, 'For sad bank')
        check('deleting Sad Bank itself doesn’t offer to cover it', not pg.locator('.msg-cover').count())
        pg.click('#msgDialog button:has-text("Go back")'); pg.wait_for_selector('#msgDialog[open]', state='detached')
        check('Go back: nothing deleted, form still open', len(descs(pg)) == 3 and pg.is_visible('#txDialog[open]'))

        delete(pg, 'For sad bank')
        pg.keyboard.press('Escape'); pg.wait_for_selector('#msgDialog[open]', state='detached')
        check('Escape on the second box = Go back', len(descs(pg)) == 3 and pg.is_visible('#txDialog[open]'))

        delete(pg, 'For sad bank')
        pg.click('#msgDialog .msg-ok'); pg.wait_for_timeout(500)
        check('Save anyway: both sides deleted, form closed', descs(pg) == ['Gas'] and not pg.is_visible('#txDialog[open]'), descs(pg))

        # the same with the cover button: delete ordinary income, cover the dip it leaves
        if not pg.is_visible('#txDialog[open]'):
            add(pg, '50', 'Refund', 'credit')
            delete(pg, 'Refund')
            pg.click('.msg-cover'); pg.wait_for_timeout(500)
            check('Cover it after a delete: refund gone, Sad Bank added', sorted(descs(pg)) == ['For sad bank', 'For sad bank', 'Gas'], descs(pg))
        check('no errors', not errors, errors)
        b.close()
finally:
    server.terminate()
print(f'{sum(checks)}/{len(checks)} checks passed')
sys.exit(0 if all(checks) else 1)
