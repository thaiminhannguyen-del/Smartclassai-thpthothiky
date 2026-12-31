"""Tạo 1 tệp HTML xem trước (chế độ demo) từ giao diện V6. Không dùng cho triển khai thật."""
import base64, re, sys
from pathlib import Path
R = Path(__file__).resolve().parents[1]; P = R / 'worker/public'
html = (P / 'index.html').read_text(encoding='utf-8')
css = (P / 'styles.css').read_text(encoding='utf-8') + '\n' + (P / 'v6.css').read_text(encoding='utf-8') + '\n' + (P / 'theme.css').read_text(encoding='utf-8')
logo = 'data:image/png;base64,' + base64.b64encode((P / 'icons/favicon-scai-v2.png').read_bytes()).decode()
html = re.sub(r'\s*<link rel="(manifest|apple-touch-icon|icon)"[^>]*>', '', html)
html = re.sub(r'\s*<link rel="stylesheet" href="\./(styles|v6|theme)\.css[^"]*">', '', html)
html = html.replace('./icons/logo-original.png', logo).replace('./hoc-tap#', './hoc-tap.html#').replace('href="./hoc-tap"', 'href="./hoc-tap.html"').replace('./giam-sat#', './giam-sat.html#')
html = re.sub(r'\s*<script src="\./(app|v6)\.js[^"]*" defer></script>', '', html)
html = html.replace('<script src="./i18n.js?v=scai-v6-lms"></script>', '<script>' + (P / 'i18n.js').read_text(encoding='utf-8') + '</script>')
html = html.replace('<title>SMART CLASS AI | Tổng quan</title>', '<title>SMART CLASS AI V6 – bản xem trước</title>\n  <meta name="claude:search" content="Bản xem trước bảng điều khiển lớp học thông minh SCAI V6 bằng tiếng Việt, chạy chế độ demo với số liệu mô phỏng. Theo dõi nhiệt độ, độ ẩm, ánh sáng, CO2, tiếng ồn, báo cháy, sơ đồ lớp bấm để điều khiển đèn quạt cửa, điểm danh AI và RFID, sơ tán, học liệu, điện năng. Có trang giới thiệu dự án, menu ngang trên cùng, tông xanh dương.">\n  <style>' + css + '''
#demo-bar{position:relative;z-index:60;background:#1a1400;color:#ffd43b;border-bottom:2px solid #ffd43b;display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;justify-content:space-between;padding:10px 18px;font:600 15px/1.4 system-ui,sans-serif}
#demo-bar button{min-height:40px;border-radius:10px;border:0;background:#ffd43b;color:#1a1400;font-weight:700;padding:0 14px;cursor:pointer}
@media(min-width:0){#demo-bar{margin-left:0}}
</style>''')
bar = '<div id="demo-bar" role="note"><span>BẢN XEM TRƯỚC – CHẾ ĐỘ DEMO: mọi số đo, học sinh (tên giả) và thiết bị đều là mô phỏng, không phải dữ liệu thật. Đăng nhập bằng mật khẩu bất kỳ.</span><button type="button" id="demo-fire">Mô phỏng sự cố cháy</button></div>'
html = html.replace('<body>', '<body>\n' + bar, 1)
js = lambda n: (n).read_text(encoding='utf-8')
_w = (R / 'worker/src/index.js').read_text(encoding='utf-8')
_rules = re.search(r'const chatFmt = .*?\n', _w).group(0) + re.search(r'function chatRules\(.*?\n}\n', _w, re.S).group(0)
tail = ('<script>' + js(R / 'preview/demo-shim.js').replace('/*__CHAT_RULES__*/', _rules) + '</script>\n<script>' + js(P / 'app.js') + '</script>\n<script>' + js(P / 'v6.js') +
        '</script>\n<script>{let on=0;document.getElementById("demo-fire").addEventListener("click",e=>{on=!on;window.SCAI_DEMO.fire(on);e.target.textContent=on?"Tắt mô phỏng cháy":"Mô phỏng sự cố cháy"})}</script>\n</body>')
html = html.replace('</body>', tail, 1)
out = R / 'preview/scai-v6-preview.html'; out.write_text(html, encoding='utf-8'); print(out, len(html))

# Trang Học tập (demo): cùng mã giao diện, máy chủ được giả lập bằng demo-lms.js
ht = (P / 'hoc-tap.html').read_text(encoding='utf-8')
ht = re.sub(r'\s*<link rel="(icon|apple-touch-icon)"[^>]*>', '', ht)
ht = re.sub(r'<link rel="stylesheet" href="\./hoc-tap\.css[^"]*">', lambda m: '<style>' + js(P / 'hoc-tap.css') + '</style>', ht)
ht = ht.replace('<title>Học tập | SMART CLASS AI</title>', '<title>Học tập (bản demo) | SMART CLASS AI</title>')
ht = ht.replace('<body>', '<body>\n<p class="note" role="note">Bản demo: tên và bài học là dữ liệu mẫu, chỉ lưu trên máy bạn. <button type="button" id="demo-reset">Làm lại từ đầu</button></p>', 1)
ht = re.sub(r'<script src="\./hoc-tap\.js[^"]*" defer></script>', lambda m: '<script>window.SCAI_LOGO=' + repr(logo) + ';window.SCAI_HOME="./scai-v6-preview.html"</script>\n<script>' + js(R / 'preview/demo-lms.js') + '</script>\n<script>' + js(P / 'hoc-tap.js') + '</script>', ht)
out = R / 'preview/hoc-tap.html'; out.write_text(ht, encoding='utf-8'); print(out, len(ht))

# Trang Giám sát an toàn (demo): camera và mô hình chạy như thật, máy chủ giả lập bằng demo-shim.js
gs = (P / 'giam-sat.html').read_text(encoding='utf-8')
gs = re.sub(r'\s*<link rel="icon"[^>]*>', '', gs)
gs = re.sub(r'<link rel="stylesheet" href="\./giam-sat\.css[^"]*">', lambda m: '<style>' + js(P / 'giam-sat.css') + '</style>', gs)
gs = re.sub(r'\s*<script src="\./giam-sat(-logic)?\.js[^"]*" defer></script>', '', gs)
gs = gs.replace('href="./#monitor"', 'href="./scai-v6-preview.html#monitor"').replace('./hoc-tap#', './hoc-tap.html#').replace('./icons/favicon-scai-v2.png', logo)
gs = gs.replace('<body>', '<body>\n<p class="gs-demo" role="note">Bản demo: cảnh báo là dữ liệu mẫu, chỉ lưu trên máy bạn. Trạng thái hai camera và sơ đồ chỗ ngồi là giả lập. Bấm "Thử cảnh báo" để xem cách hoạt động.</p>', 1)
gs = gs.replace('</body>', '<script>' + js(R / 'preview/demo-shim.js') + '\nSCAI_DEMO.openSession();</script>\n<script>' + js(P / 'giam-sat-logic.js') + '</script>\n<script>' + js(P / 'giam-sat.js') + '</script>\n</body>')
out = R / 'preview/giam-sat.html'; out.write_text(gs, encoding='utf-8'); print(out, len(gs))
