// 迁移/角色演练 + 集成测试用 PG 角色初始化脚本（仅本地/CI 临时 PG；不接触生产）。
// 用法：DATABASE_URL_ADMIN=postgres://postgres:postgres@localhost:55432/postgres APP_DB_NAME=medtech_v2_test tsx scripts/db-setup-roles.ts
// 创建：medtech_v2_owner（LOGIN，拥有库/模式）与 medtech_v2_app（LOGIN，NOSUPERUSER NOCREATEDB NOCREATEROLE，仅 DML + 序列 USAGE + 三个超时）。
import pg from 'pg';

const { Client } = pg;

export const APP_ROLE = 'medtech_v2_app';
export const OWNER_ROLE = 'medtech_v2_owner';

export interface SetupOptions {
  adminUrl: string;
  dbName: string;
  ownerPassword: string;
  appPassword: string;
  ownerRole?: string;
  appRole?: string;
}

/** 幂等建库 + 建角色 + 授权 + 角色级超时。 */
export async function setupRolesAndDatabase(opts: SetupOptions): Promise<void> {
  const ownerRole = opts.ownerRole ?? OWNER_ROLE;
  const appRole = opts.appRole ?? APP_ROLE;
  const admin = new Client({ connectionString: opts.adminUrl });
  await admin.connect();
  try {
    // 角色（幂等）
    for (const [role, password] of [
      [ownerRole, opts.ownerPassword],
      [appRole, opts.appPassword],
    ] as const) {
      const exists = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
      if (exists.rowCount === 0) {
        await admin.query(`CREATE ROLE "${role}" LOGIN PASSWORD $1`.replace('$1', `'${password.replace(/'/g, "''")}'`));
      } else {
        await admin.query(`ALTER ROLE "${role}" LOGIN PASSWORD '${password.replace(/'/g, "''")}'`);
      }
    }
    await admin.query(`ALTER ROLE "${appRole}" NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION`);
    await admin.query(`ALTER ROLE "${ownerRole}" NOSUPERUSER NOCREATEDB NOCREATEROLE`);
    // 角色级超时（s1-gates §2）
    await admin.query(`ALTER ROLE "${appRole}" SET statement_timeout = '10s'`);
    await admin.query(`ALTER ROLE "${appRole}" SET idle_in_transaction_session_timeout = '30s'`);
    await admin.query(`ALTER ROLE "${appRole}" SET lock_timeout = '3s'`);
    await admin.query(`ALTER ROLE "${appRole}" SET default_transaction_read_only = 'off'`);

    // 数据库（幂等）：owner 拥有库
    const dbExists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [opts.dbName]);
    if (dbExists.rowCount === 0) {
      await admin.query(`CREATE DATABASE "${opts.dbName}" OWNER "${ownerRole}"`);
    }
    await admin.query(`ALTER DATABASE "${opts.dbName}" OWNER TO "${ownerRole}"`);
    // 禁止 PUBLIC 在库/schema 上建对象
    await admin.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC`);
    await admin.query(`REVOKE ALL ON DATABASE "${opts.dbName}" FROM PUBLIC`);
    await admin.query(`GRANT CONNECT, TEMPORARY ON DATABASE "${opts.dbName}" TO "${appRole}"`);
    await admin.query(`GRANT CONNECT, CREATE, TEMPORARY ON DATABASE "${opts.dbName}" TO "${ownerRole}"`);
  } finally {
    await admin.end();
  }

  // 在目标库内：schema public 归 owner，app 仅 USAGE；DML 授权在迁移之后由 grantAppDml 完成
  const ownerUrl = new URL(opts.adminUrl);
  ownerUrl.username = ownerRole;
  ownerUrl.password = opts.ownerPassword;
  ownerUrl.pathname = `/${opts.dbName}`;
  const owner = new Client({ connectionString: ownerUrl.toString() });
  await owner.connect();
  try {
    await owner.query(`ALTER SCHEMA public OWNER TO "${ownerRole}"`);
    await owner.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC`);
    await owner.query(`GRANT USAGE ON SCHEMA public TO "${appRole}"`);
    await owner.query(`REVOKE ALL ON SCHEMA public FROM "${appRole}"`);
    await owner.query(`GRANT USAGE ON SCHEMA public TO "${appRole}"`);
  } finally {
    await owner.end();
  }
}

/** 迁移后：把 public 下所有表/序列的 DML 授权给 app 角色（不授予 DDL / owner）。 */
export async function grantAppDml(ownerUrl: string, appRole = APP_ROLE): Promise<void> {
  const owner = new Client({ connectionString: ownerUrl });
  await owner.connect();
  try {
    await owner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${appRole}"`);
    await owner.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${appRole}"`);
    await owner.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "${appRole}"`);
    await owner.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO "${appRole}"`);
    await owner.query(`REVOKE CREATE ON SCHEMA public FROM "${appRole}"`);
  } finally {
    await owner.end();
  }
}

if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('scripts/db-setup-roles.ts')) {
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
  await grantAppDml(ownerUrl.toString());
  console.log(`roles/database ready: ${dbName} (owner=${OWNER_ROLE}, app=${APP_ROLE})`);
}
