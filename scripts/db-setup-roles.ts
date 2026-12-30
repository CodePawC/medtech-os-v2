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

/**
 * 经 PG 的 format() 生成安全 SQL 再执行：标识符/口令只经 $1..$n 参数传递，不拼接进 SQL 文本。
 * template 中的 %I / %L 由 PostgreSQL format() 转义；template 自身也是参数（$1）。
 */
async function execFormat(client: pg.Client, template: string, ...params: unknown[]): Promise<void> {
  // format() 的第二参数是 VARIADIC "any"，未定类型的 $n 无法推断，显式 ::text（标识符/口令都是文本）
  const placeholders = params.map((_, i) => `$${i + 2}::text`).join(', ');
  const res = await client.query(
    `SELECT format($1::text${placeholders ? `, ${placeholders}` : ''}) AS stmt`,
    [template, ...params],
  );
  await client.query(res.rows[0].stmt as string);
}

/** 幂等建库 + 建角色 + 授权 + 角色级超时。 */
export async function setupRolesAndDatabase(opts: SetupOptions): Promise<void> {
  const ownerRole = opts.ownerRole ?? OWNER_ROLE;
  const appRole = opts.appRole ?? APP_ROLE;
  const admin = new Client({ connectionString: opts.adminUrl });
  await admin.connect();
  try {
    // 角色（幂等；口令不拼接进 SQL 文本，先由 format(%I/%L) 生成 SQL 再取回执行）
    for (const [role, password] of [
      [ownerRole, opts.ownerPassword],
      [appRole, opts.appPassword],
    ] as const) {
      const exists = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
      if (exists.rowCount === 0) {
        await execFormat(admin, 'CREATE ROLE %I LOGIN PASSWORD %L', role, password);
      } else {
        await execFormat(admin, 'ALTER ROLE %I LOGIN PASSWORD %L', role, password);
      }
    }
    // 角色属性：均非超级用户；app 不可建库/建角色/复制
    await execFormat(admin, 'ALTER ROLE %I NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION', appRole);
    await execFormat(admin, 'ALTER ROLE %I NOSUPERUSER NOCREATEDB NOCREATEROLE', ownerRole);
    // 角色级超时（s1-gates §2）
    await execFormat(admin, "ALTER ROLE %I SET statement_timeout = '10s'", appRole);
    await execFormat(admin, "ALTER ROLE %I SET idle_in_transaction_session_timeout = '30s'", appRole);
    await execFormat(admin, "ALTER ROLE %I SET lock_timeout = '3s'", appRole);
    await execFormat(admin, "ALTER ROLE %I SET default_transaction_read_only = 'off'", appRole);

    // 数据库（幂等）：owner 拥有库
    const dbExists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [opts.dbName]);
    if (dbExists.rowCount === 0) {
      await execFormat(admin, 'CREATE DATABASE %I OWNER %I', opts.dbName, ownerRole);
    }
    await execFormat(admin, 'ALTER DATABASE %I OWNER TO %I', opts.dbName, ownerRole);
    // 禁止 PUBLIC 在库/schema 上建对象
    await admin.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
    await execFormat(admin, 'REVOKE ALL ON DATABASE %I FROM PUBLIC', opts.dbName);
    await execFormat(admin, 'GRANT CONNECT, TEMPORARY ON DATABASE %I TO %I', opts.dbName, appRole);
    await execFormat(admin, 'GRANT CONNECT, CREATE, TEMPORARY ON DATABASE %I TO %I', opts.dbName, ownerRole);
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
    await execFormat(owner, 'ALTER SCHEMA public OWNER TO %I', ownerRole);
    await owner.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
    await execFormat(owner, 'GRANT USAGE ON SCHEMA public TO %I', appRole);
    await execFormat(owner, 'REVOKE ALL ON SCHEMA public FROM %I', appRole);
    await execFormat(owner, 'GRANT USAGE ON SCHEMA public TO %I', appRole);
  } finally {
    await owner.end();
  }
}

/** 迁移后：把 public 下所有表/序列的 DML 授权给 app 角色（不授予 DDL / owner）。 */
export async function grantAppDml(ownerUrl: string, appRole = APP_ROLE): Promise<void> {
  const owner = new Client({ connectionString: ownerUrl });
  await owner.connect();
  try {
    await execFormat(owner, 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO %I', appRole);
    await execFormat(owner, 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO %I', appRole);
    await execFormat(owner, 'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I', appRole);
    await execFormat(owner, 'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO %I', appRole);
    await execFormat(owner, 'REVOKE CREATE ON SCHEMA public FROM %I', appRole);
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
