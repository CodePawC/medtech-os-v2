/**
 * finance 数据访问层（合同 / 合同变更 / 发票）：本模块唯一允许出现 SQL 的位置（蓝图 §2.2 硬规则 2）。
 * 所有函数接受 pg.Pool（只读查询）或 pg.PoolClient（runCommand 事务内读写）。
 * DATE 列统一 to_char 为 YYYY-MM-DD 文本，金额 NUMERIC 统一 ::text 输出（禁止浮点）。
 */
import type pg from 'pg';

export type Db = pg.Pool | pg.PoolClient;

export interface ContractRow {
  id: string;
  code: string;
  name: string;
  contract_type: string;
  counterparty: string;
  amount: string;
  start_date: string | null;
  end_date: string | null;
  project_id: string | null;
  project_name?: string | null;
  status: string;
  description: string;
  created_by: string;
  created_by_name?: string;
  version: number;
  change_count?: number;
  invoice_count?: number;
  invoiced_total?: string;
  created_at: Date;
  updated_at: Date;
}

export interface ContractChangeRow {
  id: string;
  contract_id: string;
  change_type: string;
  change_date: string;
  amount_delta: string;
  reason: string;
  created_by: string;
  created_by_name?: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface InvoiceRow {
  id: string;
  direction: string;
  invoice_no: string;
  title: string;
  contract_id: string | null;
  contract_code?: string | null;
  contract_name?: string | null;
  amount_excl_tax: string;
  tax_rate: string;
  tax_amount: string;
  total_amount: string;
  issue_date: string;
  status: string;
  verified_by: string | null;
  verified_by_name?: string | null;
  verified_at: Date | null;
  remark: string;
  created_by: string;
  created_by_name?: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

const CONTRACT_SELECT = `
  SELECT c.id, c.code, c.name, c.contract_type, c.counterparty, c.amount::text AS amount,
         to_char(c.start_date, 'YYYY-MM-DD') AS start_date, to_char(c.end_date, 'YYYY-MM-DD') AS end_date,
         c.project_id, p.name AS project_name, c.status, c.description, c.created_by, u.display_name AS created_by_name,
         c.version, COALESCE(ch.cnt, 0)::int AS change_count, COALESCE(inv.cnt, 0)::int AS invoice_count,
         COALESCE(inv.total, 0)::numeric(14,2)::text AS invoiced_total, c.created_at, c.updated_at
    FROM finance_contracts c
    JOIN users u ON u.id = c.created_by
    LEFT JOIN projects p ON p.id = c.project_id
    LEFT JOIN (
      SELECT contract_id, count(*)::int AS cnt FROM finance_contract_changes GROUP BY contract_id
    ) ch ON ch.contract_id = c.id
    LEFT JOIN (
      SELECT contract_id, count(*)::int AS cnt, sum(total_amount) AS total
        FROM finance_invoices WHERE status <> 'rejected' GROUP BY contract_id
    ) inv ON inv.contract_id = c.id`;

const CHANGE_SELECT = `
  SELECT cc.id, cc.contract_id, cc.change_type, to_char(cc.change_date, 'YYYY-MM-DD') AS change_date,
         cc.amount_delta::text AS amount_delta, cc.reason, cc.created_by, u.display_name AS created_by_name,
         cc.version, cc.created_at, cc.updated_at
    FROM finance_contract_changes cc
    JOIN users u ON u.id = cc.created_by`;

const INVOICE_SELECT = `
  SELECT i.id, i.direction, i.invoice_no, i.title, i.contract_id, c.code AS contract_code, c.name AS contract_name,
         i.amount_excl_tax::text AS amount_excl_tax, i.tax_rate::text AS tax_rate, i.tax_amount::text AS tax_amount,
         i.total_amount::text AS total_amount, to_char(i.issue_date, 'YYYY-MM-DD') AS issue_date, i.status,
         i.verified_by, v.display_name AS verified_by_name, i.verified_at, i.remark, i.created_by,
         u.display_name AS created_by_name, i.version, i.created_at, i.updated_at
    FROM finance_invoices i
    JOIN users u ON u.id = i.created_by
    LEFT JOIN users v ON v.id = i.verified_by
    LEFT JOIN finance_contracts c ON c.id = i.contract_id`;

function escapeLike(q: string): string {
  return q.trim().replace(/[\\%_]/g, '\\$&');
}

/** 动态 WHERE 构造：? 占位依次替换为 $n。 */
function whereBuilder(): { where: string[]; params: unknown[]; add: (sql: string, value: unknown) => void; like: (sql: string, q: string) => void } {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown): void => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  const like = (sql: string, q: string): void => {
    params.push(`%${escapeLike(q)}%`);
    const idx = params.length;
    where.push(sql.replace(/\?/g, `$${idx}`));
  };
  return { where, params, add, like };
}

// ---- 合同 ----

export interface ListContractsFilter {
  readonly q?: string;
  readonly contractType?: string;
  readonly status?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listContracts(db: Db, f: ListContractsFilter): Promise<{ rows: ContractRow[]; total: number }> {
  const b = whereBuilder();
  if (f.contractType !== undefined) b.add('c.contract_type = ?', f.contractType);
  if (f.status !== undefined) b.add('c.status = ?', f.status);
  if (f.q !== undefined && f.q.trim() !== '') b.like('(c.code ILIKE ? OR c.name ILIKE ? OR c.counterparty ILIKE ?)', f.q);
  const clause = b.where.length > 0 ? `WHERE ${b.where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM finance_contracts c ${clause}`, b.params);
  const res = await db.query<ContractRow>(
    `${CONTRACT_SELECT} ${clause} ORDER BY c.updated_at DESC, c.id DESC LIMIT $${b.params.length + 1} OFFSET $${b.params.length + 2}`,
    [...b.params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findContractById(db: Db, id: string): Promise<ContractRow | undefined> {
  const res = await db.query<ContractRow>(`${CONTRACT_SELECT} WHERE c.id = $1`, [id]);
  return res.rows[0];
}

export async function countContractsByCode(db: Db, code: string, excludeId?: string): Promise<number> {
  const res = excludeId
    ? await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM finance_contracts WHERE code = $1 AND id <> $2`, [code, excludeId])
    : await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM finance_contracts WHERE code = $1`, [code]);
  return Number(res.rows[0]?.c ?? 0);
}

export interface InsertContractInput {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly contractType: string;
  readonly counterparty: string;
  readonly amount: string;
  readonly startDate: string | null;
  readonly endDate: string | null;
  readonly projectId: string | null;
  readonly status: string;
  readonly description: string;
  readonly createdBy: string;
}

export async function insertContract(client: pg.PoolClient, i: InsertContractInput): Promise<ContractRow> {
  const res = await client.query<ContractRow>(
    `INSERT INTO finance_contracts
       (id, code, name, contract_type, counterparty, amount, start_date, end_date, project_id, status, description, created_by, version)
     VALUES ($1, $2, $3, $4, $5, $6::numeric, $7::date, $8::date, $9, $10, $11, $12, 1)
     RETURNING id, code, name, contract_type, counterparty, amount::text AS amount,
               to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date,
               project_id, status, description, created_by, version, created_at, updated_at`,
    [i.id, i.code, i.name, i.contractType, i.counterparty, i.amount, i.startDate, i.endDate, i.projectId, i.status, i.description, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertContract returned no row');
  return row;
}

export interface ContractFieldsInput {
  readonly code: string;
  readonly name: string;
  readonly contractType: string;
  readonly counterparty: string;
  readonly amount: string;
  readonly startDate: string | null;
  readonly endDate: string | null;
  readonly projectId: string | null;
  readonly description: string;
}

/** 合同公共字段 UPDATE 片段（$1=id、$2=expectedVersion，业务列从 $3 开始）。 */
export function contractFieldsSet(f: ContractFieldsInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `code = $${s}, name = $${s + 1}, contract_type = $${s + 2}, counterparty = $${s + 3}, amount = $${s + 4}::numeric,
      start_date = $${s + 5}::date, end_date = $${s + 6}::date, project_id = $${s + 7}, description = $${s + 8}`,
    params: [f.code, f.name, f.contractType, f.counterparty, f.amount, f.startDate, f.endDate, f.projectId, f.description],
  };
}

export function contractStatusFieldsSet(status: string, startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = $${startIndex}`, params: [status] };
}

export function contractAmountFieldsSet(amount: string, startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `amount = $${startIndex}::numeric`, params: [amount] };
}

// ---- 合同变更 ----

export async function listContractChanges(db: Db, contractId: string): Promise<ContractChangeRow[]> {
  const res = await db.query<ContractChangeRow>(`${CHANGE_SELECT} WHERE cc.contract_id = $1 ORDER BY cc.change_date DESC, cc.id DESC`, [contractId]);
  return res.rows;
}

export async function findContractChangeById(db: Db, contractId: string, changeId: string): Promise<ContractChangeRow | undefined> {
  const res = await db.query<ContractChangeRow>(`${CHANGE_SELECT} WHERE cc.contract_id = $1 AND cc.id = $2`, [contractId, changeId]);
  return res.rows[0];
}

export interface InsertContractChangeInput {
  readonly id: string;
  readonly contractId: string;
  readonly changeType: string;
  readonly changeDate: string;
  readonly amountDelta: string;
  readonly reason: string;
  readonly createdBy: string;
}

export async function insertContractChange(client: pg.PoolClient, i: InsertContractChangeInput): Promise<ContractChangeRow> {
  const res = await client.query<ContractChangeRow>(
    `INSERT INTO finance_contract_changes (id, contract_id, change_type, change_date, amount_delta, reason, created_by, version)
     VALUES ($1, $2, $3, $4::date, $5::numeric, $6, $7, 1)
     RETURNING id, contract_id, change_type, to_char(change_date, 'YYYY-MM-DD') AS change_date, amount_delta::text AS amount_delta,
               reason, created_by, version, created_at, updated_at`,
    [i.id, i.contractId, i.changeType, i.changeDate, i.amountDelta, i.reason, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertContractChange returned no row');
  return row;
}

// ---- 发票 ----

export interface ListInvoicesFilter {
  readonly q?: string;
  readonly direction?: string;
  readonly status?: string;
  readonly contractId?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listInvoices(db: Db, f: ListInvoicesFilter): Promise<{ rows: InvoiceRow[]; total: number }> {
  const b = whereBuilder();
  if (f.direction !== undefined) b.add('i.direction = ?', f.direction);
  if (f.status !== undefined) b.add('i.status = ?', f.status);
  if (f.contractId !== undefined) b.add('i.contract_id = ?', f.contractId);
  if (f.q !== undefined && f.q.trim() !== '') b.like('(i.invoice_no ILIKE ? OR i.title ILIKE ?)', f.q);
  const clause = b.where.length > 0 ? `WHERE ${b.where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM finance_invoices i ${clause}`, b.params);
  const res = await db.query<InvoiceRow>(
    `${INVOICE_SELECT} ${clause} ORDER BY i.issue_date DESC, i.updated_at DESC, i.id DESC LIMIT $${b.params.length + 1} OFFSET $${b.params.length + 2}`,
    [...b.params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findInvoiceById(db: Db, id: string): Promise<InvoiceRow | undefined> {
  const res = await db.query<InvoiceRow>(`${INVOICE_SELECT} WHERE i.id = $1`, [id]);
  return res.rows[0];
}

export async function listInvoicesByContract(db: Db, contractId: string, limit = 50): Promise<InvoiceRow[]> {
  const res = await db.query<InvoiceRow>(
    `${INVOICE_SELECT} WHERE i.contract_id = $1 ORDER BY i.issue_date DESC, i.id DESC LIMIT $2`,
    [contractId, limit],
  );
  return res.rows;
}

export async function countInvoiceNo(db: Db, direction: string, invoiceNo: string, excludeId?: string): Promise<number> {
  const res = excludeId
    ? await db.query<{ c: string }>(
        `SELECT count(*)::text AS c FROM finance_invoices WHERE direction = $1 AND invoice_no = $2 AND id <> $3`,
        [direction, invoiceNo, excludeId],
      )
    : await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM finance_invoices WHERE direction = $1 AND invoice_no = $2`, [direction, invoiceNo]);
  return Number(res.rows[0]?.c ?? 0);
}

export interface InsertInvoiceInput {
  readonly id: string;
  readonly direction: string;
  readonly invoiceNo: string;
  readonly title: string;
  readonly contractId: string | null;
  readonly amountExclTax: string;
  readonly taxRate: string;
  readonly taxAmount: string;
  readonly totalAmount: string;
  readonly issueDate: string;
  readonly remark: string;
  readonly createdBy: string;
}

export async function insertInvoice(client: pg.PoolClient, i: InsertInvoiceInput): Promise<InvoiceRow> {
  const res = await client.query<InvoiceRow>(
    `INSERT INTO finance_invoices
       (id, direction, invoice_no, title, contract_id, amount_excl_tax, tax_rate, tax_amount, total_amount, issue_date, status, remark, created_by, version)
     VALUES ($1, $2, $3, $4, $5, $6::numeric, $7::numeric, $8::numeric, $9::numeric, $10::date, 'pending_verification', $11, $12, 1)
     RETURNING id, direction, invoice_no, title, contract_id, amount_excl_tax::text AS amount_excl_tax, tax_rate::text AS tax_rate,
               tax_amount::text AS tax_amount, total_amount::text AS total_amount, to_char(issue_date, 'YYYY-MM-DD') AS issue_date,
               status, verified_by, verified_at, remark, created_by, version, created_at, updated_at`,
    [i.id, i.direction, i.invoiceNo, i.title, i.contractId, i.amountExclTax, i.taxRate, i.taxAmount, i.totalAmount, i.issueDate, i.remark, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertInvoice returned no row');
  return row;
}

export interface InvoiceFieldsInput {
  readonly direction: string;
  readonly invoiceNo: string;
  readonly title: string;
  readonly contractId: string | null;
  readonly amountExclTax: string;
  readonly taxRate: string;
  readonly taxAmount: string;
  readonly totalAmount: string;
  readonly issueDate: string;
  readonly remark: string;
}

export function invoiceFieldsSet(f: InvoiceFieldsInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `direction = $${s}, invoice_no = $${s + 1}, title = $${s + 2}, contract_id = $${s + 3}, amount_excl_tax = $${s + 4}::numeric,
      tax_rate = $${s + 5}::numeric, tax_amount = $${s + 6}::numeric, total_amount = $${s + 7}::numeric, issue_date = $${s + 8}::date, remark = $${s + 9}`,
    params: [f.direction, f.invoiceNo, f.title, f.contractId, f.amountExclTax, f.taxRate, f.taxAmount, f.totalAmount, f.issueDate, f.remark],
  };
}

export function invoiceStatusFieldsSet(
  status: string,
  opts: { verifiedBy?: string | null; clearVerified?: boolean; setVerifiedAt?: boolean } = {},
  startIndex = 3,
): { setSql: string; params: unknown[] } {
  const s = startIndex;
  if (opts.setVerifiedAt) {
    return { setSql: `status = $${s}, verified_by = $${s + 1}, verified_at = now()`, params: [status, opts.verifiedBy ?? null] };
  }
  if (opts.clearVerified) {
    return { setSql: `status = $${s}, verified_by = NULL, verified_at = NULL`, params: [status] };
  }
  return { setSql: `status = $${s}`, params: [status] };
}

// ---- 公共辅助 ----

export async function projectExists(db: Db, id: string): Promise<boolean> {
  const res = await db.query<{ id: string }>(`SELECT id FROM projects WHERE id = $1`, [id]);
  return res.rows.length > 0;
}

export async function contractExists(db: Db, id: string): Promise<boolean> {
  const res = await db.query<{ id: string }>(`SELECT id FROM finance_contracts WHERE id = $1`, [id]);
  return res.rows.length > 0;
}

export interface ProjectOptionRow {
  readonly id: string;
  readonly code: string;
  readonly name: string;
}

export async function listProjectOptions(db: Db): Promise<ProjectOptionRow[]> {
  const res = await db.query<ProjectOptionRow>(`SELECT id, code, name FROM projects ORDER BY updated_at DESC, id DESC LIMIT 200`);
  return res.rows;
}

export async function listContractOptions(db: Db): Promise<{ id: string; code: string; name: string }[]> {
  const res = await db.query<{ id: string; code: string; name: string }>(`SELECT id, code, name FROM finance_contracts ORDER BY updated_at DESC, id DESC LIMIT 200`);
  return res.rows;
}
