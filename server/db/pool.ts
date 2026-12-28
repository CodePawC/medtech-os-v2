import pg from 'pg';
import type { AppEnv } from '../config/env.js';
import { msToPgDuration } from '../config/env.js';

const { Pool } = pg;

/**
 * 应用运行期连接池：只使用 DATABASE_URL（medtech_v2_app 角色，仅 DML）。
 * 迁移使用独立脚本与 owner 连接，本模块与启动路径不 import 迁移库、不读取 owner 连接。
 */
export interface PoolOptions {
  connectionString: string;
  max?: number;
  connectionTimeoutMillis?: number;
  statementTimeoutMs?: number;
  idleInTxTimeoutMs?: number;
  lockTimeoutMs?: number;
  applicationName?: string;
  ssl?: boolean | { rejectUnauthorized: boolean };
}

export function createPool(opts: PoolOptions): pg.Pool {
  return new Pool({
    connectionString: opts.connectionString,
    max: opts.max ?? 10,
    connectionTimeoutMillis: opts.connectionTimeoutMillis ?? 5000,
    idleTimeoutMillis: 30000,
    allowExitOnIdle: false,
    application_name: opts.applicationName ?? 'medtech-v2-app',
    ...(opts.ssl !== undefined ? { ssl: opts.ssl } : {}),
    // 会话级兜底：即使角色级 ALTER ROLE 未生效，也在建连时设置超时（仅当前会话）。
    options: [
      `-c statement_timeout=${opts.statementTimeoutMs ?? 10000}`,
      `-c idle_in_transaction_session_timeout=${opts.idleInTxTimeoutMs ?? 30000}`,
      `-c lock_timeout=${opts.lockTimeoutMs ?? 3000}`,
      `-c application_name=${opts.applicationName ?? 'medtech-v2-app'}`,
    ].join(' '),
  });
}

export function createAppPool(env: AppEnv): pg.Pool {
  return createPool({
    connectionString: env.DATABASE_URL,
    max: env.PG_POOL_MAX,
    connectionTimeoutMillis: env.PG_CONNECTION_TIMEOUT_MS,
    statementTimeoutMs: env.PG_STATEMENT_TIMEOUT_MS,
    idleInTxTimeoutMs: env.PG_IDLE_IN_TX_TIMEOUT_MS,
    lockTimeoutMs: env.PG_LOCK_TIMEOUT_MS,
    applicationName: 'medtech-v2-app',
  });
}

/** 启动时只读诊断：确认应用连接角色与生效超时（不含密码/连接串）。 */
export async function describeSession(pool: pg.Pool): Promise<{
  role: string;
  statementTimeout: string;
  idleInTransactionSessionTimeout: string;
  lockTimeout: string;
  serverVersion: string;
}> {
  const res = await pool.query<{
    role: string;
    st: string;
    it: string;
    lt: string;
    ver: string;
  }>(
    `SELECT current_user AS role,
            current_setting('statement_timeout') AS st,
            current_setting('idle_in_transaction_session_timeout') AS it,
            current_setting('lock_timeout') AS lt,
            current_setting('server_version') AS ver`,
  );
  const row = res.rows[0];
  if (!row) throw new Error('describeSession: empty result');
  return {
    role: row.role,
    statementTimeout: row.st,
    idleInTransactionSessionTimeout: row.it,
    lockTimeout: row.lt,
    serverVersion: row.ver,
  };
}

export { msToPgDuration };
export type { pg };
