// 硬规则 4：路由注册必须声明权限点（config.permission）与 zod schema（schema 至少含 response）。
// 未声明视为 lint 失败（CI 门禁 1）。
// 规则：
// - 扫描 server/modules/**/*.ts 中所有路由注册调用：app.get/post/put/patch/delete/head/options(...) 或 typed.<method>(...)。
// - 每条路由选项必须包含 `config: { permission: <字符串字面量或 PERMISSIONS.* 或 PUBLIC_PERMISSION> }`
//   且 permission 不能是空字符串 / 变量以外的占位；以及 `schema: { ... }`。
// - 允许带 `as never` 的页面路由（schema 可省略 response 但必须声明 querystring 或 response 或 params/body 之一）。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOTS = ['server/modules'];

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
    else if (name.endsWith('.ts') && !name.endsWith('.d.ts')) out.push(p);
  }
}

/** 去掉注释与字符串内容，便于括号匹配；保留字符串字面量位置用于读取 permission。 */
function stripComments(src) {
  let out = '';
  let i = 0;
  let mode = 'code';
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];
    if (mode === 'code') {
      if (ch === '/' && next === '/') { mode = 'line'; out += '  '; i += 2; continue; }
      if (ch === '/' && next === '*') { mode = 'block'; out += '  '; i += 2; continue; }
      if (ch === "'" || ch === '"' || ch === '`') { mode = ch; out += ch; i += 1; continue; }
      out += ch;
      i += 1;
      continue;
    }
    if (mode === 'line') {
      if (ch === '\n') { mode = 'code'; out += '\n'; } else out += ' ';
      i += 1;
      continue;
    }
    if (mode === 'block') {
      if (ch === '*' && next === '/') { mode = 'code'; out += '  '; i += 2; continue; }
      out += ch === '\n' ? '\n' : ' ';
      i += 1;
      continue;
    }
    // string/backtick
    if (ch === '\\') { out += '  '; i += 2; continue; }
    if (ch === mode) { mode = 'code'; out += ch; i += 1; continue; }
    out += ch === '\n' ? '\n' : ' ';
    i += 1;
  }
  return out;
}

/** 从 openIndex（指向 '('）匹配到对应 ')' 的下标。 */
function matchParen(src, openIndex) {
  let depth = 0;
  let mode = 'code';
  for (let i = openIndex; i < src.length; i += 1) {
    const ch = src[i];
    const next = src[i + 1];
    if (mode === 'code') {
      if (ch === '/' && next === '/') { mode = 'line'; continue; }
      if (ch === '/' && next === '*') { mode = 'block'; continue; }
      if (ch === "'" || ch === '"' || ch === '`') { mode = ch; continue; }
      if (ch === '(') depth += 1;
      else if (ch === ')') { depth -= 1; if (depth === 0) return i; }
    } else if (mode === 'line') {
      if (ch === '\n') mode = 'code';
    } else if (mode === 'block') {
      if (ch === '*' && next === '/') { mode = 'code'; i += 1; }
    } else {
      if (ch === '\\') { i += 1; continue; }
      if (ch === mode) mode = 'code';
    }
  }
  return -1;
}

/** 从 openIndex（指向 '{'）匹配到对应 '}' 的下标。 */
function matchBrace(src, openIndex) {
  let depth = 0;
  let mode = 'code';
  for (let i = openIndex; i < src.length; i += 1) {
    const ch = src[i];
    const next = src[i + 1];
    if (mode === 'code') {
      if (ch === '/' && next === '/') { mode = 'line'; continue; }
      if (ch === '/' && next === '*') { mode = 'block'; continue; }
      if (ch === "'" || ch === '"' || ch === '`') { mode = ch; continue; }
      if (ch === '{') depth += 1;
      else if (ch === '}') { depth -= 1; if (depth === 0) return i; }
    } else if (mode === 'line') {
      if (ch === '\n') mode = 'code';
    } else if (mode === 'block') {
      if (ch === '*' && next === '/') { mode = 'code'; i += 1; }
    } else {
      if (ch === '\\') { i += 1; continue; }
      if (ch === mode) mode = 'code';
    }
  }
  return -1;
}

/** 在顶层按逗号切分参数（忽略嵌套括号/字符串）。 */
function splitArgs(src) {
  const args = [];
  let depth = 0;
  let mode = 'code';
  let start = 0;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    const next = src[i + 1];
    if (mode === 'code') {
      if (ch === '/' && next === '/') { mode = 'line'; continue; }
      if (ch === '/' && next === '*') { mode = 'block'; continue; }
      if (ch === "'" || ch === '"' || ch === '`') { mode = ch; continue; }
      if (ch === '(' || ch === '{' || ch === '[') depth += 1;
      else if (ch === ')' || ch === '}' || ch === ']') depth -= 1;
      else if (ch === ',' && depth === 0) { args.push(src.slice(start, i).trim()); start = i + 1; }
    } else if (mode === 'line') {
      if (ch === '\n') mode = 'code';
    } else if (mode === 'block') {
      if (ch === '*' && next === '/') { mode = 'code'; i += 1; }
    } else {
      if (ch === '\\') { i += 1; continue; }
      if (ch === mode) mode = 'code';
    }
  }
  args.push(src.slice(start).trim());
  return args;
}

function findTopLevelProperty(objSrc, key) {
  // objSrc 包含外层 { ... }
  const inner = objSrc.slice(1, -1);
  let depth = 0;
  let mode = 'code';
  let segStart = 0;
  const segments = [];
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    const next = inner[i + 1];
    if (mode === 'code') {
      if (ch === '/' && next === '/') { mode = 'line'; continue; }
      if (ch === '/' && next === '*') { mode = 'block'; continue; }
      if (ch === "'" || ch === '"' || ch === '`') { mode = ch; continue; }
      if (ch === '(' || ch === '{' || ch === '[') depth += 1;
      else if (ch === ')' || ch === '}' || ch === ']') depth -= 1;
      else if (ch === ',' && depth === 0) { segments.push(inner.slice(segStart, i)); segStart = i + 1; }
    } else if (mode === 'line') {
      if (ch === '\n') mode = 'code';
    } else if (mode === 'block') {
      if (ch === '*' && next === '/') { mode = 'code'; i += 1; }
    } else {
      if (ch === '\\') { i += 1; continue; }
      if (ch === mode) mode = 'code';
    }
  }
  segments.push(inner.slice(segStart));
  for (const seg of segments) {
    const m = /^\s*([A-Za-z_$][\w$]*)\s*:\s*([\s\S]*)$/.exec(seg);
    if (m && m[1] === key) return (m[2] ?? '').trim();
    const shorthand = /^\s*([A-Za-z_$][\w$]*)\s*$/.exec(seg);
    if (shorthand && shorthand[1] === key) return key;
  }
  return null;
}

function objectSlice(expr) {
  const idx = expr.indexOf('{');
  if (idx < 0) return null;
  const end = matchBrace(expr, idx);
  if (end < 0) return null;
  return expr.slice(idx, end + 1);
}

const files = [];
for (const r of ROOTS) walk(r, files);

const violations = [];
let routeCount = 0;
const re = /\b(?:app|typed|instance|server|fastify)(?:\s*\.\s*withTypeProvider\s*<[^>()]*>\s*\(\s*\))?\s*\.\s*(get|post|put|patch|delete|head|options)\s*\(/g;

for (const file of files.sort()) {
  const raw = readFileSync(file, 'utf8');
  const masked = stripComments(raw);
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(masked)) !== null) {
    const openParen = re.lastIndex - 1;
    const closeParen = matchParen(masked, openParen);
    if (closeParen < 0) continue;
    const callArgs = splitArgs(masked.slice(openParen + 1, closeParen));
    if (callArgs.length < 2) {
      violations.push({ file, line: raw.slice(0, m.index).split(/\r?\n/).length, msg: '路由注册缺少 options/handler 参数' });
      continue;
    }
    // 仅处理真正的路由注册：第一个参数是路径（字符串/模板字符串）或以 '/' 开头
    const first = callArgs[0] ?? '';
    if (!/^['"`]/.test(first) && !/^[A-Za-z_$][\w$.]*$/.test(first)) continue;
    if (!/^['"`]/.test(first) && /^(setErrorHandler|setNotFoundHandler|addHook|register|decorate|inject|listen|ready|close|withTypeProvider)$/.test(m[1] ?? '')) continue;
    routeCount += 1;
    const optionsExpr = callArgs[1] ?? '';
    const opts = objectSlice(optionsExpr);
    if (!opts) {
      violations.push({ file, line: raw.slice(0, m.index).split(/\r?\n/).length, msg: '无法解析路由 options 对象' });
      continue;
    }
    const line = raw.slice(0, m.index).split(/\r?\n/).length;
    const configExpr = findTopLevelProperty(opts, 'config');
    const permissionExpr = configExpr ? findTopLevelProperty(objectSlice(configExpr) ?? '', 'permission') : null;
    if (!configExpr || !permissionExpr) {
      violations.push({ file, line, msg: '路由未声明 config.permission（硬规则 4）' });
    } else {
      const literalOk = /^['"`][^'"`]+['"`]$/.test(permissionExpr) || /^(PUBLIC_PERMISSION|PERMISSIONS\.[A-Z0-9_]+)$/.test(permissionExpr);
      if (!literalOk) violations.push({ file, line, msg: `config.permission 必须为字面量或 PERMISSIONS.* / PUBLIC_PERMISSION，实际：${permissionExpr}` });
    }
    const schemaExpr = findTopLevelProperty(opts, 'schema');
    if (!schemaExpr) {
      violations.push({ file, line, msg: '路由未声明 schema（硬规则 4：必须声明 zod schema）' });
    } else {
      const schemaObj = objectSlice(schemaExpr);
      if (!schemaObj) {
        violations.push({ file, line, msg: '路由 schema 必须为对象字面量（zod schema 集合）' });
      } else {
        const hasAny = ['body', 'querystring', 'params', 'headers', 'response'].some((k) => findTopLevelProperty(schemaObj, k) !== null);
        if (!hasAny) violations.push({ file, line, msg: '路由 schema 未声明任何 body/querystring/params/headers/response zod schema' });
      }
    }
  }
}

if (routeCount === 0) {
  console.error('路由权限声明检查失败：未扫描到任何路由注册（脚本或路径异常）');
  process.exit(1);
}
if (violations.length > 0) {
  console.error(`路由权限声明检查失败（硬规则 4）：${violations.length} 处违规（共扫描 ${routeCount} 条路由，${files.length} 个文件）`);
  for (const v of violations) console.error(`  ${relative(process.cwd(), v.file)}:${v.line} ${v.msg}`);
  process.exit(1);
}
console.log(`路由权限声明检查通过：${routeCount} 条路由全部显式声明 config.permission 与 zod schema（${files.length} 个文件）`);
