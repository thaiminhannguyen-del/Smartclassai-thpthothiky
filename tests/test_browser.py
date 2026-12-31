"""Smoke test of original LHTM UI with mocked HTTPS API. Run with Playwright."""
import json, mimetypes
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
checks=0
def ck(x,msg):
    global checks
    assert x,msg
    checks+=1
with sync_playwright() as p:
    opts={'args':['--no-sandbox']}
    if Path('/usr/bin/chromium').exists(): opts['executable_path']='/usr/bin/chromium'
    browser=p.chromium.launch(**opts)
    for viewport in [{'width':1366,'height':900},{'width':390,'height':844}]:
        page=browser.new_page(viewport=viewport, service_workers='block')
        auth=[False]; commands=[]; errors=[]; active=[None]; selected=[None]; present=set(); roster=[("chi_kien","Dư Chí Kiên","EB:B2:4B:05"),("gia_hung","Trần Gia Hưng",None),("hao_nam","Phan Hạo Nam",None),("the_phat","Trịnh Thế Phát",None),("hoang_thinh","Nguyễn Hoàng Thịnh",None),("thien_kim","Trương Thiên Kim",None),("kha_uyen","Trần Khả Uyên",None),("thanh_nguyen","Lê Châu Thanh Nguyên",None),("khanh_ngoc","Lý Khánh Ngọc",None),("thanh_tan","Nguyễn Thanh Tân","3D:AB:2A:06")]
        page.on('pageerror',lambda e: errors.append(str(e)))
        def api(route):
            path=route.request.url.split('/api/',1)[-1].split('?')[0]
            state={'online':True,'temperature':31,'humidity':65,'light_pct':28,'updated_at':1760000000000}
            controls={'system_active':True,'light_mode':'auto','light_on':True,'fan_mode':'auto','fan_pct':100,'door_open':False}
            data={'ok':True}
            if path=='auth/session':data['authenticated']=auth[0]
            elif path=='auth/login':auth[0]=True
            elif path=='auth/logout':auth[0]=False
            elif path=='public/status':data.update(state)
            elif path=='public/camera':data['url']=''
            elif path=='admin/status':data.update(device=state,controls=controls,pending=0)
            elif path=='admin/attendance':
                data.update(total=10,present=len(present),absent=10-len(present),students=[dict(id=i,name=n,uid=u,present=i in present,source='ai' if i in present else None,first_seen=1760000000000 if i in present else None) for i,n,u in roster],scans=[],active=active[0],session=selected[0],camera_receiving=bool(active[0]),device_ready=bool(active[0]))
            elif path=='admin/attendance-session':
                b=route.request.post_data_json
                if b['action']=='start':
                    active[0]=dict(id=b['session_id'],class_date='2026-12-04',started_at=1760000000000,ended_at=None);selected[0]=active[0];present.clear()
                else:
                    selected[0]=dict(active[0],ended_at=1760000001000);active[0]=None
                data['active']=active[0]
            elif path=='admin/history':data.update(days=[],sessions=[])
            elif path=='admin/command':commands.append(route.request.post_data_json);data['id']='mock-id'
            route.fulfill(status=200,content_type='application/json',body=json.dumps(data))
        def asset(route):
            url=route.request.url
            if not url.startswith('https://lhtm.test/'): return route.fulfill(status=404,body='')
            path=url.split('https://lhtm.test/',1)[1].split('?',1)[0] or 'index.html'
            f=ROOT/'worker/public'/path
            if not f.is_file(): return route.fulfill(status=404,body='')
            route.fulfill(path=str(f),content_type=mimetypes.guess_type(f)[0] or 'application/octet-stream')
        page.route('**/*',asset)
        page.route('**/api/**',api)
        page.add_init_script("sessionStorage.setItem('scai-gate','1')")
        page.goto('https://lhtm.test/#home',wait_until='domcontentloaded')
        page.wait_for_function("document.querySelector('#connection-label').textContent === 'YOLO UNO Online'")
        ck(page.locator('#reading-temp').inner_text()=='31','reading displayed')
        ck(page.locator('#controls-panel').is_hidden(),'admin control gated')
        page.locator('#auth-toggle').click()
        page.locator('#admin-password').fill('mock')
        page.locator('#auth-form button[type=submit]').click()
        page.wait_for_function("document.querySelector('#auth-toggle').textContent === 'Đăng xuất'")
        ck(page.locator('#controls-gate').is_hidden(),'login accepted')
        page.wait_for_function("!document.querySelector('#cmd-fan').disabled")
        page.locator('#cmd-fan').click()
        page.wait_for_function("!document.querySelector('#cmd-fan').disabled")
        ck(any(c['target']=='fan' for c in commands),'fan command uses existing endpoint')
        page.locator('#cmd-light').click()
        page.wait_for_function("!document.querySelector('#cmd-light').disabled")
        ck(any(c['target']=='light' for c in commands),'light command uses existing endpoint')
        page.locator('.nav-item[data-route=attendance]').click()
        page.wait_for_function("document.querySelector('#roster').children.length === 10")
        ck(page.locator('#roster .roster-row').count()==10,'ten students')
        ck(page.locator('#roster small').all_text_contents().count('AI + RFID')==2,'only two RFID labels')
        page.locator('#session-start').click()
        page.wait_for_function("document.querySelector('#session-state').textContent === 'Đang điểm danh'")
        present.add('gia_hung');present.add('chi_kien')
        page.locator('#session-current').click()
        page.wait_for_function("document.querySelectorAll('#roster .roster-badge.present').length===2")
        ck(page.locator('#camera-roster-list .roster-badge.present').count()==2,'camera page in sync')
        page.locator('#session-stop').click()
        page.wait_for_function("document.querySelector('#session-state').textContent === 'Chưa mở phiên'")
        ck(len(present)==2,'stop preserves recorded attendance')
        page.locator('#session-start').click()
        page.wait_for_function("document.querySelectorAll('#roster .roster-badge.present').length===0")
        ck(not present,'new session resets count')
        page.locator('.nav-item[data-route=monitor]').click()
        ck(page.locator('#camera-url').is_visible(),'camera UI retained')
        page.locator('.nav-item[data-route=settings]').click()
        ck(page.locator('#settings-login').is_visible(),'settings retained')
        ck(not errors,'no browser JS errors')
        page.close()
    browser.close()
print('PASS',checks,'desktop/mobile UI checks with mocked API')
