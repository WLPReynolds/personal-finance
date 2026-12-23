"""v0.15.31 — expense receipts in the person's own Drive (claude/receipts-sync-design.md).
Phone: a claim with a photo and a PDF made BEFORE Drive is connected (as with receipts
from older versions), then connect: both upload to Finance/Receipts, byte for byte.
Desktop joins: sees two receipts, downloads none until one is tapped, then fetches it.
A 6 MB PDF goes by Google's two-step upload. Share fetches what's missing. Removing one
bins its Drive file and the other device's copy. Clean-up of paid claims. No upload when
sync is off. Clock from Wed 23 Dec 2026. Run: python3 dev/e2e/receipts_v01531.py"""
from common import *
from playwright.sync_api import sync_playwright
import datetime
from PIL import Image

server, URL = start_server(8792)
errors, checks, dialogs = [], [], []
JPG = os.path.join(OUT, 'receipt-sync.jpg'); Image.new('RGB', (3000, 4000), (200, 90, 60)).save(JPG)
PDF = os.path.join(OUT, 'Hotel bill.pdf'); Image.new('RGB', (600, 800), (255, 255, 255)).save(PDF)
BIG = os.path.join(OUT, 'Big bill.pdf'); open(BIG, 'wb').write(open(PDF, 'rb').read() + os.urandom(6 * 1024 * 1024))

def check(label, ok, detail=''):
    checks.append((label, bool(ok))); print(('PASS ' if ok else 'FAIL ') + label + (f'  [{detail}]' if detail else ''))
def device(b, w, h, mobile):
    ctx = b.new_context(viewport={'width': w, 'height': h}, is_mobile=mobile, has_touch=mobile, device_scale_factor=2 if mobile else 1, accept_downloads=True)
    ctx.add_init_script(FAKE_AUTH)
    ctx.route('https://www.googleapis.com/**', handle)
    ctx.route('https://accounts.google.com/**', lambda r, q: r.abort())
    ctx.route('https://www.gov.uk/bank-holidays.json', lambda r, q: r.abort())
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errors.append(f'{w}px pageerror: {e}'))
    pg.on('console', lambda m: m.type in ('error', 'warning') and 'ERR_' not in m.text and errors.append(f'{w}px console: {m.text}'))
    def on_dialog(d): dialogs.append(d.message); d.accept()
    pg.on('dialog', on_dialog)
    pg.clock.install(time=datetime.datetime(2026, 12, 23, 18, 0, 0))
    pg.goto(URL)
    return pg
def receipts(): return [f for f in drive.values() if f.get('data') is not None and not f['trashed']]
def metas(pg):
    return pg.evaluate("""() => new Promise((res) => { const r = indexedDB.open('finance-tracker-photos', 1); r.onupgradeneeded = () => { r.result.createObjectStore('meta', { keyPath: 'id' }); r.result.createObjectStore('data'); }; r.onsuccess = () => {
      const g = r.result.transaction('meta').objectStore('meta').getAll(); g.onsuccess = () => { res(g.result); r.result.close(); }; }; })""")
def refs():
    l = json.loads(drive_files()[0]['text'])['ledger']
    return [r for t in l['transactions'] for r in t.get('receipts', []) if not r.get('gone')]
def pump(pg, until, what, n=60):
    for _ in range(n):
        if until(): return
        pg.clock.run_for(1000); pg.wait_for_timeout(100)
    raise AssertionError(f'never happened: {what}')
def sync_now(pg):
    pg.click('#syncChip'); pg.clock.run_for(500); pg.wait_for_timeout(700)
def open_claim(pg):
    pg.click('.entry:has-text("Premier Inn")'); pg.wait_for_selector('#txDialog[open]'); pg.wait_for_selector('#txDialog .exp-add-photo'); pg.wait_for_timeout(300)
def close_claim(pg):
    pg.click('#txDialog .sheet-head button[aria-label=Close]'); pg.wait_for_timeout(200)
def save(pg):
    pg.click('#txDialog button[type=submit]'); pg.wait_for_selector('#txDialog[open]', state='detached'); pg.wait_for_timeout(400)
def connect(pg):
    settings_click(pg, '#settingsDialog button:has-text("Connect Google Drive")')
    pg.wait_for_function("/Synced/.test(document.getElementById('syncChip').textContent)")

try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        phone = device(b, 390, 844, True)
        fill_setup(phone, ['0'], [('MBNA', 'credit', 'mbna')])
        phone.fill('.setup-form input[type=date]', '2026-12-01')
        phone.click('.setup-form button[type=submit]'); phone.wait_for_selector('.feed')
        phone.click('.banner-edit:has-text("Account")'); phone.wait_for_selector('#accountDialog[open]')
        phone.check('#accountDialog label.check:has-text("Can have expense claims") input')
        phone.click('#accountDialog button[type=submit]'); phone.wait_for_selector('#accountDialog[open]', state='detached'); phone.wait_for_timeout(300)
        phone.click('#fab'); phone.wait_for_selector('#txDialog[open]')
        phone.fill('#txDialog .amount-input.big', '189'); phone.fill('#txDialog input[list=descList]', 'Premier Inn'); phone.fill('#txDialog input[type=date]', '2026-12-21')
        phone.check('#txDialog .exp-fields label.check input')
        check('sync off: receipts said to be on this device only', 'kept on this device only' in phone.text_content('#txDialog'))
        phone.set_input_files('#txDialog .exp-fields input[type=file]', [JPG, PDF]); phone.wait_for_selector('#txDialog .exp-thumb-pdf'); phone.wait_for_timeout(300)
        save(phone)
        phone.clock.run_for(8000); phone.wait_for_timeout(300)
        check('sync off: nothing uploaded, two receipts here', not receipts() and len(metas(phone)) == 2)

        connect(phone)
        pump(phone, lambda: len(refs()) == 2, 'both receipts listed in personal.json')
        rs = receipts()
        folder = drive[rs[0]['parent']]
        check('connecting uploads the receipts already on the phone', len(rs) == 2, [f['name'] for f in rs])
        check('…into Finance/Receipts', folder['name'] == 'Receipts' and drive[folder['parent']]['name'] == 'Finance')
        pdf = [f for f in rs if f['mime'] == 'application/pdf'][0]; jpg = [f for f in rs if f['mime'] == 'image/jpeg'][0]
        check('the PDF arrives byte for byte', pdf['data'] == open(PDF, 'rb').read(), len(pdf['data']))
        check('the photo is an ordinary JPEG', jpg['data'][:3] == b'\xff\xd8\xff' and jpg['data'][-2:] == b'\xff\xd9')
        check('readable file names', all(re.fullmatch(r'2026-12-21-Premier-Inn-[0-9a-f]{12}\.(pdf|jpg)', f['name']) for f in rs))
        text = drive_files()[0]['text']
        check('no receipt data or email address in personal.json', 'base64' not in text and 'wayne@example.com' not in text and len(text) < 6000, len(text))
        open_settings(phone, 'expenses'); phone.wait_for_timeout(300)
        check('⚙ says they’re in Drive', 'In your Google Drive (Finance/Receipts): 2.' in phone.text_content('#receiptDriveLine') and 'Waiting' not in phone.text_content('#receiptDriveLine'), phone.text_content('#receiptDriveLine'))
        phone.screenshot(path=f'{OUT}/v01531-1-settings.png')
        close_settings(phone)

        desk = device(b, 1200, 850, False)
        desk.wait_for_selector('.setup-form'); connect(desk); desk.wait_for_selector('table.grid'); close_settings(desk)
        settings_click(desk, '#settingsDialog .seg-btn:has-text("List")'); close_settings(desk); desk.wait_for_selector('.feed')
        open_claim(desk)
        check('the other device shows both, from Drive, with nothing downloaded', desk.locator('#txDialog .exp-thumb-cloud').count() == 2 and len(metas(desk)) == 0)
        check('v0.15.32: tiles not fetched yet say which is the PDF', desk.locator('#txDialog .exp-thumb-cloud .exp-art-pdf').count() == 1 and desk.locator('#txDialog .exp-art-cloud').count() == 2)
        check('says kept in Drive', 'kept in your Google Drive' in desk.text_content('#txDialog'))
        desk.locator('#txDialog .exp-thumbs').scroll_into_view_if_needed()
        desk.screenshot(path=f'{OUT}/v01531-2-cloud.png')
        with desk.context.expect_page() as pop:
            desk.click('#txDialog .exp-thumb-cloud:has-text("Tap to get")')
        pop.value.close()
        desk.wait_for_selector('#txDialog .exp-thumb img[src^="blob:"]'); desk.wait_for_timeout(300)
        check('a tap gets that one only, opens it and shows the picture', len(metas(desk)) == 1 and desk.evaluate("document.querySelector('#txDialog .exp-thumb img').naturalWidth") > 0
              and desk.locator('#txDialog .exp-thumb-cloud').count() == 1)
        desk.screenshot(path=f'{OUT}/v01531-3-fetched.png')
        close_claim(desk)

        # Share with one still only in Drive
        desk.click('.banner-claims'); desk.wait_for_selector('#claimsDialog[open]')
        check('claim list counts both', desk.text_content('#claimsDialog .exp-cam') == '2')
        desk.click('#claimsDialog button:has-text("Select to share")'); desk.check('#claimsDialog .exp-pick')
        desk.evaluate('() => { navigator.share = undefined; }')
        got = []; desk.on('download', lambda d: got.append(d.suggested_filename))
        desk.click('#claimsDialog .exp-sharebar button:has-text("Share")'); desk.wait_for_timeout(1500)
        check('Share fetches the missing one first', sorted(x[-3:] for x in got) == ['jpg', 'pdf'] and len(metas(desk)) == 2, got)
        desk.click('#claimsDialog .win-close')

        # a 6 MB PDF added at the desk
        open_claim(desk)
        desk.set_input_files('#txDialog .exp-fields input[type=file]', [BIG]); desk.wait_for_timeout(400); save(desk)
        pump(desk, lambda: len(refs()) == 3, 'the big PDF listed')
        big = [f for f in receipts() if len(f['data'] or b'') > 5_000_000]
        check('a PDF over 5 MB uploads, byte for byte', len(big) == 1 and big[0]['data'] == open(BIG, 'rb').read())
        check('nothing uploaded twice', len(receipts()) == 3)

        # removed on the phone
        sync_now(phone); open_claim(phone)
        check('phone sees the desk’s receipt as in Drive', phone.locator('#txDialog .exp-thumb-cloud').count() == 1)
        phone.locator('#txDialog .exp-thumbs').scroll_into_view_if_needed()
        phone.screenshot(path=f'{OUT}/v01531-4-phone.png')
        phone.emulate_media(color_scheme='dark'); phone.screenshot(path=f'{OUT}/v01531-5-phone-dark.png'); phone.emulate_media(color_scheme='light')
        phone.click('#txDialog .exp-thumb:has-text("Hotel bill") .exp-thumb-x'); save(phone)
        pump(phone, lambda: len(refs()) == 2 and pdf['trashed'], 'removed PDF in the bin')
        check('removing one puts its Drive file in the bin, others untouched', pdf['trashed'] and not jpg['trashed'] and not big[0]['trashed'])
        sync_now(desk); desk.wait_for_timeout(500)
        check('the other device’s copy goes too', sorted(m.get('name', '') for m in metas(desk)) == ['', 'Big bill.pdf'], [m.get('name') for m in metas(desk)])

        # clean-up of paid claims
        phone.click('.banner-claims'); phone.wait_for_selector('#claimsDialog[open]')
        for s in ('Submitted', 'Paid'):
            phone.click(f'#claimsDialog .exp-tick:has-text("{s}"):not(.on)'); phone.wait_for_timeout(400)
        phone.click('#claimsDialog .win-close')
        settings_click(phone, '#settingsDialog button:has-text("Delete receipts of paid claims")'); phone.wait_for_timeout(500)
        check('clean-up counts the one only in Drive, and says where from', dialogs[-1].startswith('Delete 2 receipts (') and 'your Google Drive and all your devices' in dialogs[-1], dialogs[-1])
        close_settings(phone)
        pump(phone, lambda: not receipts(), 'all receipts binned')
        check('all gone from Drive and the phone, claim kept', not refs() and not metas(phone) and '"status":"paid"' in drive_files()[0]['text'].replace(' ', ''))
        sync_now(desk); desk.wait_for_timeout(500)
        check('…and from the desk', not metas(desk))
        for pg in (phone, desk):
            check('no clash, still Synced', 'Synced' in pg.text_content('#syncChip'), pg.text_content('#syncChip'))
        b.close()
finally:
    server.terminate()
    os.remove(BIG)

print('\nerrors:', '; '.join(errors) or 'none')
print(f'{sum(ok for _, ok in checks)}/{len(checks)} checks passed')
sys.exit(0 if all(ok for _, ok in checks) and not errors else 1)
