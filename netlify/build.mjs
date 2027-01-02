// Dựng thư mục dist/ và gom các tệp SQL thành một mô-đun để đóng gói cùng máy chủ.
import {cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
const at = p => new URL('../' + p, import.meta.url);
rmSync(at('dist/'), {recursive: true, force: true});
cpSync(at('worker/public/'), at('dist/'), {recursive: true});
rmSync(at('dist/README.md'), {force: true});
mkdirSync(at('dist/demo/'));
for (const f of ['scai-v6-preview.html', 'hoc-tap.html', 'giam-sat.html']) cpSync(at('preview/' + f), at('dist/demo/' + f));
cpSync(at('preview/scai-v6-preview.html'), at('dist/demo/index.html'));
// Chương trình chạy trên laptop, trang Giám sát cho tải về
for (const f of ['camera_ip_bao_luc.py', 'chay_giam_sat.bat']) cpSync(at('ai_training/' + f), at('dist/tai-ve/' + f));
const files = readdirSync(at('worker/migrations/')).filter(f => f.endsWith('.sql')).sort();
writeFileSync(at('netlify/lib/migrations.gen.mjs'), '// Tạo tự động bởi netlify/build.mjs\nexport default ' + JSON.stringify(files.map(f => readFileSync(at('worker/migrations/' + f), 'utf8')), null, 1) + ';\n');
console.log(`dist/ xong, ${files.length} tệp SQL`);
