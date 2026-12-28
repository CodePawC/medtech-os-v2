// Eta 模板“不算状态”检查（s1-gates §1 模板禁用清单）：
// 禁止：switch、new Date、Date.now、权限判断（role === / permission 判断）、金额/状态比较、
//       .reduce(/.filter(/.map( 里的业务计算、内联 <script>（无 src）、hx-on:*、hx-vals="js:..."、内联 style=""。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOTS = ['server/views', 'server/modules'];
const RULES = [
  { id: 'no-switch', re: /\bswitch\s*\(/, msg: '模板禁止 switch' },
  { id: 'no-new-date', re: /\bnew\s+Date\b/, msg: '模板禁止 new Date()（时间判断放 service）' },
  { id: 'no-date-now', re: /\bDate\.now\s*\(/, msg: '模板禁止 Date.now()' },
  { id: 'no-permission-check', re: /\b(role|permission|permissions|can[A-Z]\w*)\s*(===|!==|==|!=)/, msg: '模板禁止权限判断（role/permission 比较）' },
  { id: 'no-role-keyword-check', re: /\b(role|permission)\b\s*(&&|\|\||\?)/, msg: '模板禁止权限判断（role/permission 逻辑）' },
  { id: 'no-reduce', re: /\.reduce\s*\(/, msg: '模板禁止 .reduce( 业务计算' },
  { id: 'no-filter', re: /\.filter\s*\(/, msg: '模板禁止 .filter( 业务计算' },
  { id: 'no-map-business', re: /\.map\s*\(/, msg: '模板禁止 .map(（列表用 for/each；需要派生数据放 service）' },
  { id: 'no-amount-compare', re: /(amount|money|price|total|budget)\s*(===|!==|==|!=|>=|<=|>|<)/i, msg: '模板禁止金额比较/计算' },
  { id: 'no-status-compare', re: /\b(status|state)\s*(===|!==|==|!=)/i, msg: '模板禁止状态比较（可执行动作由 service 准备）' },
  { id: 'no-inline-script', re: /<script(?![^>]*\bsrc\s*=)[^>]*>/i, msg: '禁止内联 <script>（无 src）' },
  { id: 'no-inline-handler', re: /\son[a-z]+\s*=\s*["']/i, msg: '禁止内联事件处理器 on*="..."' },
  { id: 'no-hx-on', re: /\bhx-on[:a-z-]*\s*=/i, msg: '禁止 hx-on:* 内联 JS' },
  { id: 'no-hx-vals-js', re: /\bhx-vals\s*=\s*["']js:/i, msg: '禁止 hx-vals="js:..."（需 eval）' },
  { id: 'no-inline-style', re: /\sstyle\s*=\s*["']/i, msg: '禁止内联 style=""（CSP style-src self）' },
];

function walk(dir, out) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (name.endsWith('.eta')) out.push(p);
  }
}

const files = [];
for (const r of ROOTS) walk(r, files);

let violations = 0;
for (const file of files.sort()) {
  const src = readFileSync(file, 'utf8');
  const lines = src.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    for (const rule of RULES) {
      if (rule.re.test(line)) {
        // 允许：注释行、简单三元展示文案（含 ? : 且不含比较的）——不匹配以上规则即放行
        violations += 1;
        console.error(`${relative(process.cwd(), file)}:${i + 1} [${rule.id}] ${rule.msg}\n    ${line.trim()}`);
      }
    }
  }
}
if (violations > 0) {
  console.error(`\n模板检查失败：${violations} 处违规（共扫描 ${files.length} 个 .eta 模板）`);
  process.exit(1);
}
console.log(`模板检查通过：${files.length} 个 .eta 模板，无内联脚本/内联样式/hx-on/复杂逻辑`);
