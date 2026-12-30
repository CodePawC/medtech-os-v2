// 兼容门禁（蓝图 §3.4 / §2.6 门禁 8）：
// 1) stylelint 检查原生 CSS；
// 2) doiuse 按 browserslist（chrome >= 109）扫描禁用 CSS 特性（color-mix/oklch/嵌套等）；
// 3) 禁用清单扫描（CSS/模板）；
// 4) es-check 校验增强脚本（ES2019）与 htmx-init.js；
// 5) browserslist 基线确认（chrome >= 109）。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import postcss from 'postcss';
import doiuse from 'doiuse';

const failures = [];
const ok = (msg) => console.log(`  [OK] ${msg}`);
const fail = (msg) => { failures.push(msg); console.error(`  [FAIL] ${msg}`); };

function walk(dir, exts, out, ignore = []) {
  let entries;
  try { entries = readdirSync(dir); } catch { return; }
  for (const name of entries) {
    const p = join(dir, name);
    if (ignore.some((ig) => p.replace(/\\/g, '/').includes(ig))) continue;
    const st = statSync(p);
    if (st.isDirectory()) walk(p, exts, out, ignore);
    else if (exts.some((e) => name.endsWith(e))) out.push(p);
  }
}

function run(cmd, args) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', shell: process.platform === 'win32' });
  return { status: res.status, out: `${res.stdout ?? ''}${res.stderr ?? ''}` };
}
const bin = (name) => (process.platform === 'win32' ? `node_modules\\.bin\\${name}.cmd` : `node_modules/.bin/${name}`);
function runNpx(args) {
  return run(process.platform === 'win32' ? 'npx.cmd' : 'npx', args);
}

// 1) stylelint
const cssFiles = [];
walk('public/css', ['.css'], cssFiles, ['htmx']);
const sl = run(bin('stylelint'), cssFiles);
if (sl.status === 0) ok(`stylelint 通过（${cssFiles.length} 个 CSS 文件）`);
else fail(`stylelint 失败：\n${sl.out}`);

// 2) doiuse（chrome >= 109）
const doiuseFeatures = [];
for (const file of cssFiles) {
  const css = readFileSync(file, 'utf8');
  const result = await postcss([doiuse({ browsers: ['chrome >= 109', 'edge >= 109'], ignore: ['rem'], onFeature: (feature) => doiuseFeatures.push({ file, feature }) })]).process(css, { from: file });
  for (const w of result.warnings()) doiuseFeatures.push({ file, message: w.text });
}
if (doiuseFeatures.length === 0) ok('doiuse 通过：CSS 无 Chrome 109 不支持特性');
else fail(`doiuse 命中 ${doiuseFeatures.length} 处：\n${doiuseFeatures.map((f) => `    ${f.file}: ${f.message ?? f.feature}`).join('\n')}`);

// 3) 禁用清单扫描（CSS + Eta 模板）
const bannedCss = [
  [/color-mix\s*\(/i, 'color-mix()（Chrome 111+）'],
  [/oklch\s*\(|oklab\s*\(|\blch\s*\(/i, 'oklch/oklab/lch（Chrome 111+）'],
  [/@starting-style/i, '@starting-style（Chrome 117+）'],
  [/text-wrap\s*:\s*balance/i, 'text-wrap: balance（Chrome 114+）'],
  [/field-sizing/i, 'field-sizing（Chrome 123+）'],
  [/\bsubgrid\b/i, 'subgrid（Chrome 117+）'],
  [/@view-transition|view-transition-name/i, 'View Transitions（Chrome 111+）'],
  [/@layer\b/i, '@layer（蓝图禁用清单）'],
  [/@property\b/i, '@property（蓝图禁用清单）'],
  [/\bdvh\b|\bsvh\b|\blvh\b/i, 'dvh/svh/lvh（需 vh 回退，基线禁用）'],
  [/\bbackdrop-filter\s*:/i, 'backdrop-filter（需 -webkit- 回退，基线禁用）'],
];
const tplFiles = [];
walk('server/views', ['.eta'], tplFiles);
const bannedTpl = [[/<style[\s>]/i, '模板内联 <style>']];
let bannedHits = 0;
for (const file of [...cssFiles, ...tplFiles]) {
  // 先去掉注释再扫描，避免说明性注释误报
  const raw = readFileSync(file, 'utf8');
  const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '');
  for (const [re, label] of file.endsWith('.css') ? bannedCss : bannedTpl) {
    if (re.test(src)) { bannedHits += 1; fail(`${relative(process.cwd(), file)} 命中禁用项：${label}`); }
  }
}
if (bannedHits === 0) ok(`禁用清单扫描通过（${cssFiles.length} CSS + ${tplFiles.length} 模板，无 color-mix/oklch/@layer/@property/nesting 等）`);

// 4) es-check：既有增强脚本 ES2019；议价房间脚本使用动态 import()（ES2020）且仅进房间时按需加载；vendor 第三方 bundle 不校验
const es1 = run(bin('es-check'), ['es2019', 'public/js/htmx-init.js', 'public/js/app.js', 'public/js/app.src.js']);
if (es1.status === 0) ok('es-check es2019 通过：public/js/htmx-init.js, app.js, app.src.js');
else fail(`es-check 失败：\n${es1.out}`);
const es2 = run(bin('es-check'), ['es2020', 'public/js/negotiation-room.js', 'public/js/negotiation-room.src.js']);
if (es2.status === 0) ok('es-check es2020 通过：public/js/negotiation-room.js, negotiation-room.src.js（动态 import()，仅房间页加载）');
else fail(`es-check 失败（negotiation-room）：\n${es2.out}`);

// 5) browserslist 基线
const bl = runNpx(['browserslist']);
if (bl.status === 0 && /chrome 109/.test(bl.out)) ok(`browserslist 基线包含 chrome 109（${bl.out.trim().split(/\r?\n/).slice(0, 3).join(', ')} ...）`);
else fail(`browserslist 检查失败：${bl.out}`);

if (failures.length > 0) {
  console.error(`\n兼容门禁失败：${failures.length} 项`);
  process.exit(1);
}
console.log('兼容门禁通过（stylelint + doiuse chrome>=109 + 禁用清单 + es-check es2019 + browserslist）');
