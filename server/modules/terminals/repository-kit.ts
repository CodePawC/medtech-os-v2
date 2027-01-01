/**
 * terminals 仓库公共工具：DB 类型、LIKE 转义、选项行与空引用工具（仅被本模块 repository-*.ts 使用）。
 */
import type pg from 'pg';

export type Db = pg.Pool | pg.PoolClient;

export interface OptionRow {
  readonly id: string;
  readonly name: string;
}

export function escapeLike(q: string): string {
  return q.trim().replace(/[\\%_]/g, '\\$&');
}

export function dateOnly(v: Date | string | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v.slice(0, 10);
  const y = v.getFullYear();
  const m = String(v.getMonth() + 1).padStart(2, '0');
  const d = String(v.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
