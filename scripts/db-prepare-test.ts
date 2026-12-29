// 本地/CI 测试库准备：建角色/库 → owner 执行迁移 → 授予 app 仅 DML。仅本地/CI 临时 PG。
import { spawnSync } from 'node:child_process';
import { setupRolesAndDatabase, grantAppDml, OWNER_ROLE, APP_ROLE } from './db-setup-roles.js';

const adminUrl = process.env.DATABASE_URL_ADMIN;
if (!adminUrl) {
  console.error('DATABASE_URL_ADMIN 未设置（仅本地/CI 临时 PG 管理员连接）');
  process.exit(1);
}
const dbName = process.env.APP_DB_NAME ?? 'medtech_v2_test';
const ownerPassword = process.env.OWNER_PASSWORD ?? 'owner_local_dev';
const appPassword = process.env.APP_PASSWORD ?? 'app_local_dev';

await setupRolesAndDatabase({ adminUrl, dbName, ownerPassword, appPassword });
const ownerUrl = new URL(adminUrl);
ownerUrl.username = OWNER_ROLE;
ownerUrl.password = ownerPassword;
ownerUrl.pathname = `/${dbName}`;

const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const res = spawnSync(npx, ['node-pg-migrate', 'up', '-m', 'server/db/migrations', '-j', 'ts', '-t', 'pgmigrations'], {
  env: { ...process.env, DATABASE_URL: ownerUrl.toString() },
  encoding: 'utf8',
  shell: true,
});
if (res.status !== 0) {
  console.error(res.stdout, res.stderr);
  process.exit(1);
}
await grantAppDml(ownerUrl.toString());
console.log(`test db ready: ${dbName} (owner=${OWNER_ROLE}, app=${APP_ROLE})`);
