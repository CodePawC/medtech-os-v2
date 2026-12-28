// 依赖边界负向验证（s1-gates §1 执行要求）：
// 为 6 条 forbidden 规则各生成一个临时违规夹具（放在对应规则 from 路径匹配的真实目录内），
// 逐一确认 depcruise 真实报错（exit code != 0 且输出命中对应规则 ID），验证后立即删除夹具。
// CI 每次运行都会重新执行本脚本（违规夹具不保留在仓库中；脚本位于 scripts/，不属于 depcruise 扫描范围）。
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';

const bin = process.platform === 'win32' ? 'node_modules\\.bin\\depcruise.cmd' : 'node_modules/.bin/depcruise';

const cases = [
  {
    rule: 'no-server-to-frontend',
    file: join('server', '__neg_fixture__', 'server-to-frontend.ts'),
    code: `// 负向夹具：server 导入前端模块\nimport '../../public/js/app.src.js';\nexport const x = 1;\n`,
  },
  {
    rule: 'no-cross-module-internal',
    file: join('server', 'modules', '__neg_fixture_cross__', 'service.ts'),
    code: `// 负向夹具：模块 A 直接导入模块 B 的非 service 入口（routes）\nimport { buildHomeViewModel } from '../home/routes.js';\nexport const x = buildHomeViewModel;\n`,
  },
  {
    rule: 'no-routes-to-db',
    file: join('server', 'modules', '__neg_fixture_routes__', 'routes.ts'),
    // routes 导入同模块内 repository.ts（相对路径）——depcruise 会真实解析到 repository.ts 并命中
    code: `// 负向夹具：routes 直接 import repository（SQL 只允许在 repository.ts）\nimport { getX } from './repository.js';\nexport const x = getX;\n`,
    extraFiles: [{ file: join('server', 'modules', '__neg_fixture_routes__', 'repository.ts'), code: `export const getX = 1;\n` }],
  },
  {
    rule: 'no-module-to-external-sdk',
    file: join('server', 'modules', '__neg_fixture_sdk__', 'service.ts'),
    code: `// 负向夹具：modules 直接 import minio（外部 SDK 只允许走 adapters）\nimport * as minio from 'minio';\nexport const x = minio;\n`,
  },
  {
    rule: 'no-business-to-adapter-internal',
    file: join('server', 'modules', '__neg_fixture_adapter__', 'service.ts'),
    code: `// 负向夹具：业务模块深入 adapters 内部实现\nimport { secret } from '../../adapters/livekit/internal.js';\nexport const x = secret;\n`,
    extraFiles: [{ file: join('server', 'adapters', 'livekit', 'internal.ts'), code: `export const secret = 1;\n` }],
  },
  {
    rule: 'no-kernel-to-modules',
    file: join('server', 'kernel', '__neg_fixture_kernel__.ts'),
    code: `// 负向夹具：kernel 反向依赖业务模块\nimport { buildHomeViewModel } from '../modules/home/routes.js';\nexport const x = buildHomeViewModel;\n`,
  },
];

let failed = 0;
const results = [];
const created = [];
const createdDirs = [];
function ensureDir(file) {
  const d = dirname(file);
  if (!existsSync(d)) {
    mkdirSync(d, { recursive: true });
    createdDirs.push(d);
  }
}

try {
  for (const c of cases) {
    // 每个用例前清理已创建夹具（避免上一个用例的违规残留干扰）
    for (const f of created.splice(0)) if (existsSync(f)) rmSync(f, { force: true });
    for (const d of createdDirs.splice(0).reverse()) if (existsSync(d)) rmSync(d, { recursive: true, force: true });
    ensureDir(c.file);
    writeFileSync(c.file, c.code, 'utf8');
    created.push(c.file);
    for (const ef of c.extraFiles ?? []) {
      ensureDir(ef.file);
      writeFileSync(ef.file, ef.code, 'utf8');
      created.push(ef.file);
    }
    const res = spawnSync(bin, ['--config', '.dependency-cruiser.cjs', 'server'], { encoding: 'utf8', shell: process.platform === 'win32' });
    const out = `${res.stdout ?? ''}${res.stderr ?? ''}`;
    const hit = res.status !== 0 && out.includes(c.rule);
    if (hit) {
      results.push(`[PASS] ${c.rule} → depcruise exit=${res.status}，输出命中规则 ${c.rule}`);
    } else {
      failed += 1;
      results.push(`[FAIL] ${c.rule} → depcruise exit=${res.status}，未命中规则（输出片段：${out.slice(0, 300).replace(/\s+/g, ' ')}）`);
    }
  }
} finally {
  for (const f of created) if (existsSync(f)) rmSync(f, { force: true });
  for (const d of createdDirs.reverse()) if (existsSync(d)) rmSync(d, { recursive: true, force: true });
}

for (const line of results) console.log(line);
if (failed > 0) {
  console.error(`\n依赖边界负向验证失败：${failed}/${cases.length} 条规则未被触发`);
  process.exit(1);
}
console.log(`\n依赖边界负向验证通过：${cases.length}/6 条规则均真实触发 depcruise 报错，夹具已删除`);
