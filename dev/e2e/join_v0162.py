"""v0.16.2 — sharing the joint account from Wayne's desktop and joining it on
Alison's phone, with the REAL google-auth.js and a stand-in for Google's
full-page picker. Two Drives; sharing is emulated, so she can open joint.json
only once it is shared and picked. Wrong picks, cancel, a forged answer, the
wrong Google account, the passphrase lock, stop sharing. Clock 10 Jan 2027.
Run: python3 dev/e2e/join_v0162.py"""
import common
from common import *
from playwright.sync_api import sync_playwright
import datetime

server, URL = start_server(8786)
errors, checks, asked_urls = [], [], []
wayne = dict(email='wayne@example.com', name='Wayne R', files=common.drive)
alison = dict(email='alison@example.com', name='Alison R', files={})
shares = {}   # file id -> {share id: email}
pick = {'mode': 'ok', 'file': None}
signed_in = {'as': None}  # who Alison's tokens belong to, when it isn't her

def check(label, ok, detail=''):
    checks.append((label, bool(ok))); print(('PASS ' if ok else 'FAIL ') + label + (f'  [{detail}]' if detail and not ok else ''))
def js(route, obj, status=200): route.fulfill(status=status, body=json.dumps(obj), content_type='application/json')
def handler(me):
    other = alison if me is wayne else wayne
    def go(route, request):
        path = urllib.parse.urlparse(request.url).path
        if path == '/drive/v3/about': return js(route, {'user': {'emailAddress': (signed_in['as'] if me is alison else None) or me['email']}})
        m = re.search(r'/files/([^/]+)(/permissions(?:/([^/]+))?)?$', path); fid = m and m.group(1)
        if m and m.group(2):
            s = shares.setdefault(fid, {})
            if request.method == 'POST':
                body = json.loads(request.post_data); s[f'p{next(ids)}'] = body['emailAddress']; return js(route, {'id': 'x', 'sent': body})
            if request.method == 'DELETE': s.pop(m.group(3), None); return route.fulfill(status=204, body='')
            return js(route, {'permissions': [{'id': 'o', 'type': 'user', 'role': 'owner', 'emailAddress': me['email']}] + [{'id': k, 'type': 'user', 'role': 'writer', 'emailAddress': e, 'displayName': alison['name']} for k, e in s.items()]})
        home = me['files']
        if fid and fid not in home and fid in other['files'] and me['email'] in shares.get(fid, {}).values(): home = other['files']
        if fid in home and request.method == 'GET' and 'ownedByMe' in request.url:
            return js(route, {'name': home[fid]['name'], 'trashed': home[fid]['trashed'], 'ownedByMe': home is me['files'], 'capabilities': {'canEdit': True}, 'owners': [{'displayName': (me if home is me['files'] else other)['name']}]})
        common.drive = home
        try: handle(route, request)
        finally: common.drive = wayne['files']
    return go
def google(route, request):
    if 'trigger_onepick' not in request.url: return route.abort()
    asked_urls.append(request.url)
    p = dict(urllib.parse.parse_qsl(urllib.parse.urlparse(request.url).query))
    a = {'state': p['state'], 'access_token': 'test-token', 'expires_in': '3599', 'picked_file_ids': pick['file']}
    if pick['mode'] == 'cancel': a = {'state': p['state'], 'error': 'access_denied'}
    if pick['mode'] == 'forged': a['state'] = 'someone-else'
    route.fulfill(content_type='text/html', body=f"<script>location.replace({json.dumps(p['redirect_uri'] + '#' + urllib.parse.urlencode(a))})</script>")
def device(b, me, w, h, mobile, label):
    ctx = b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2 if mobile else 1, is_mobile=mobile, has_touch=mobile)
    ctx.add_init_script(GIS_STUB)
    ctx.route('https://www.googleapis.com/**', handler(me))
    ctx.route('https://accounts.google.com/**', google)
    ctx.route('https://www.gov.uk/bank-holidays.json', lambda r, q: r.abort())
    pg = ctx.new_page(); pg.set_default_timeout(8000)
    pg.on('console', lambda m: m.type == 'error' and 'ERR_' not in m.text and 'accounts.google.com' not in m.text and '404' not in m.text and errors.append(f'{label} console: {m.text}'))
    pg.on('pageerror', lambda e: errors.append(f'{label} pageerror: {e}'))
    pg.clock.install(time=datetime.datetime(2027, 1, 10, 9, 0, 0))
    pg.goto(URL)
    return pg
def file_id(who, name): return next(k for k, f in who['files'].items() if f['name'] == name and not f['folder'] and not f['trashed'])
def joint_file(): return json.loads(wayne['files'][file_id(wayne, 'joint.json')]['text'])['ledger']
def toast_has(pg, text): pg.wait_for_function('t => { const e = document.getElementById("toast"); return e && !e.hidden && e.textContent.includes(t); }', arg=text, timeout=8000)
def connect(pg):
    open_settings(pg); settings_click(pg, '#settingsDialog button:has-text("Connect Google Drive")')
    pg.wait_for_function('() => /Synced/.test(document.getElementById("syncChip").textContent)', timeout=8000)
def choose(pg, mode='ok', file=None):
    """Through Settings to Google and back; returns the message box's text."""
    pick.update(mode=mode, file=file)
    close_settings(pg); open_settings(pg, 'joint')
    pg.click('#settingsDialog .joint-join'); pg.click('#jointShareDialog button:has-text("Choose file")')
    pg.wait_for_selector('#msgDialog[open]', timeout=10000)
    return pg.text_content('#msgDialog')
def ok(pg): pg.click('#msgDialog .msg-ok'); pg.wait_for_selector('#msgDialog[open]', state='detached')

try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        desk = device(b, wayne, 1440, 900, False, 'desk')
        fill_setup(desk, ['3600', '6', '1000']); desk.fill('.setup-form input[type=date]', '2026-10-01')
        desk.click('.setup-form button[type=submit]'); desk.wait_for_selector('table.grid')
        connect(desk); open_settings(desk, 'joint')
        desk.wait_for_selector('.joint-section .joint-join')
        check('first time: set up, or join', desk.text_content('.joint-on') == 'Set up a new joint account')
        desk.click('.joint-section .joint-on'); desk.wait_for_selector('#settingsDialog .joint-setup')
        desk.fill('#settingsDialog .joint-setup .amount-input', '1234.56'); desk.fill('#settingsDialog .joint-setup input[type=date]', '2026-10-01')
        desk.click('#settingsDialog .joint-setup button[type=submit]'); toast_has(desk, 'Joint account added')
        desk.evaluate('(document.getElementById("toast") || {}).hidden = true'); close_settings(desk); desk.click('#syncChip'); toast_has(desk, 'Joint: synced')
        joint_id = file_id(wayne, 'joint.json')

        # ---- Alison, before it's shared
        ali = device(b, alison, 390, 844, True, 'alison')
        fill_setup(ali, ['2000'], [('Alison current', 'current', 'other')]); ali.fill('.setup-form input[type=date]', '2026-10-01')
        ali.click('.setup-form button[type=submit]'); ali.wait_for_selector('.feed'); connect(ali)
        open_settings(ali, 'joint'); ali.wait_for_selector('.joint-join'); ali.screenshot(path=f'{OUT}/v0162-1-choice.png')
        check('not shared yet: refused, and says who to ask', 'still shared with you' in choose(ali, file=joint_id)); ok(ali)

        # ---- Wayne shares it
        open_settings(desk, 'joint')
        check('his side says where it is kept', 'Kept in your Google Drive' in desk.text_content('.joint-where'))
        desk.click('.joint-share'); desk.wait_for_selector('#jointShareDialog input[type=email]')
        check('not shared with anyone yet', 'Not shared with anyone' in desk.text_content('#jointShareDialog'))
        desk.fill('#jointShareDialog input[type=email]', alison['email']); desk.click('#jointShareDialog button[type=submit]')
        desk.wait_for_selector('#jointShareDialog .link-card'); desk.screenshot(path=f'{OUT}/v0162-2-shared.png')
        check('shared: her name, and the steps for her phone', 'Alison R' in desk.text_content('#jointShareDialog') and 'Now, on their phone' in desk.text_content('#jointShareDialog'))
        check('and says so right there', 'Shared with alison@example.com' in desk.text_content('.joint-note'))
        check('only joint.json is shared', [k for k, v in shares.items() if v] == [joint_id], shares)

        # ---- picks that mustn't work
        check('cancelled: nothing changed', 'nothing has changed' in choose(ali, 'cancel')); ok(ali)
        check('an answer it didn’t ask for is ignored', 'ignored' in choose(ali, 'forged', joint_id)); ok(ali)
        check('her own personal.json is refused', 'isn’t a joint account file' in choose(ali, file=file_id(alison, 'personal.json'))); ok(ali)
        signed_in['as'] = 'someone@example.com'
        said = choose(ali, file=joint_id)
        check('the wrong Google account is refused, naming both', all(x in said for x in ['alison@example.com', 'someone@example.com'])); ok(ali)
        signed_in['as'] = None
        keys = ali.evaluate("""() => new Promise((res) => { const r = indexedDB.open('finance-tracker', 1); r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').getAllKeys(); q.onsuccess = () => res(q.result); }; })""")
        check('none of that left a joint account behind', not any(k.startswith('joint') for k in keys), keys)

        # ---- joining, with the passphrase lock on (the answer has to wait for the unlock)
        close_settings(ali); open_settings(ali); settings_click(ali, '#settingsDialog button:has-text("Turn on passphrase lock")'); ali.wait_for_selector('#lockDialog[open]')
        ali.fill('#lockNew', 'blue kettle river'); ali.fill('#lockAgain', 'blue kettle river'); ali.click('#lockDialog button[type=submit]')
        ali.wait_for_selector('#lockDialog[open]', state='detached', timeout=15000)
        pick.update(mode='ok', file=joint_id); close_settings(ali); open_settings(ali, 'joint'); ali.click('.joint-join'); ali.screenshot(path=f'{OUT}/v0162-3-join.png')
        ali.click('#jointShareDialog button:has-text("Choose file")'); ali.wait_for_selector('#unlockPass')
        check('the sign-in is not left in the address', 'access_token' not in ali.url and '#' not in ali.url, ali.url)
        ali.fill('#unlockPass', 'blue kettle river'); ali.click('.lock-form button[type=submit]')
        ali.wait_for_selector('#msgDialog[open]', timeout=15000); text = ali.text_content('#msgDialog')
        ali.screenshot(path=f'{OUT}/v0162-4-joined.png')
        check('joined, with the balance to compare', 'You’ve joined' in text and '£1,234.56 today' in text, text)
        check('with the lock on, no sign-in in plain storage', 'test-token' not in ali.evaluate('JSON.stringify({...localStorage})'))
        q = dict(urllib.parse.parse_qsl(urllib.parse.urlparse(asked_urls[-1]).query))
        check('the picker was given her account and the app’s own address', q.get('login_hint') == alison['email'] and q['redirect_uri'] == URL, q)
        ok(ali); ali.wait_for_selector('#settingsDialog .joint-name'); ali.screenshot(path=f'{OUT}/v0162-5-settings.png')
        st = ali.text_content('#settingsDialog')
        check('her side says where it is kept, with no sharing or backup buttons', 'Kept in Wayne R’s Google Drive' in st and 'Joint backups…' not in st and not ali.locator('.joint-share').count(), st)
        check('no joint folder or file made in her own Drive', not any('oint' in f['name'] for f in alison['files'].values()), [f['name'] for f in alison['files'].values()])
        ali.fill('.joint-name input', 'Alison'); ali.click('.joint-name button'); toast_has(ali, 'Name saved'); close_settings(ali)
        ali.evaluate('(document.getElementById("toast") || {}).hidden = true'); ali.click('#syncChip'); toast_has(ali, 'Joint: synced')
        check('her change is in the shared file', 'Alison' in json.dumps(joint_file()))

        # ---- stop sharing
        desk.click('#jointShareDialog button:has-text("Stop sharing")'); desk.wait_for_selector('#msgDialog[open]'); desk.click('#msgDialog .msg-ok'); desk.wait_for_selector('.joint-note:has-text("No longer shared")')
        ali.evaluate('(document.getElementById("toast") || {}).hidden = true'); ali.click('#syncChip'); toast_has(ali, 'still shared with you')
        open_settings(ali, 'joint')
        check('unshared: says so, keeps her copy, makes no new file', ali.locator('button:has-text("Choose the shared file again")').count() == 1 and not any('oint' in f['name'] for f in alison['files'].values()))
        ali.screenshot(path=f'{OUT}/v0162-6-unshared.png')
        desk.wait_for_timeout(200); desk.fill('#jointShareDialog input[type=email]', alison['email']); desk.click('#jointShareDialog button[type=submit]'); desk.wait_for_selector('#jointShareDialog .link-card')
        close_settings(ali); ali.evaluate('(document.getElementById("toast") || {}).hidden = true'); ali.click('#syncChip'); toast_has(ali, 'Joint: synced')
        check('shared again: carries on', True)
        b.close()
finally:
    server.terminate()

print()
print('errors:', errors if errors else 'none')
bad = [c for c in checks if not c[1]]
print(f'{len(checks) - len(bad)}/{len(checks)} checks passed')
sys.exit(1 if bad or errors else 0)
