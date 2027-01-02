/**
 * terminals 设备台账数据访问：terminal_devices（TRM-）+ terminal_devices_history。
 * 本模块唯一允许出现设备台账 SQL 的文件之一（批次/变动/盘点各自 repository-*.ts）。
 */
import type pg from 'pg';
import { dateOnly, escapeLike, type Db, type OptionRow } from './repository-kit.js';

export type { Db, OptionRow };

export interface TerminalDeviceRow {
  id: string;
  asset_code: string;
  name: string;
  category_id: string;
  category_name?: string;
  department_id: string | null;
  department_name?: string | null;
  supplier_id: string | null;
  supplier_name?: string | null;
  responsible_staff_id: string | null;
  responsible_staff_name?: string | null;
  device_type: string;
  hostname: string;
  ip_address: string;
  mac_address: string;
  os_name: string;
  spec: string;
  model: string;
  serial_no: string;
  manufacturer: string;
  status: string;
  location: string;
  purchase_amount: string | null;
  purchased_at: Date | null;
  warranty_until: Date | null;
  intake_batch_id: string | null;
  intake_batch_no?: string | null;
  remark: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface TerminalHistoryRow {
  id: string;
  terminal_device_id: string;
  device_version: number;
  action: string;
  from_status: string | null;
  to_status: string;
  operator_id: string;
  operator_name: string;
  comment: string;
  decided_at: Date;
  created_at: Date;
  updated_at: Date;
}

export const DEVICE_SELECT = `
  SELECT t.id, t.asset_code, t.name, t.category_id, c.name AS category_name,
         t.department_id, d.name AS department_name, t.supplier_id, s.name AS supplier_name,
         t.responsible_staff_id, st.name AS responsible_staff_name,
         t.device_type, t.hostname, t.ip_address, t.mac_address, t.os_name, t.spec, t.model, t.serial_no,
         t.manufacturer, t.status, t.location, t.purchase_amount::text AS purchase_amount,
         t.purchased_at, t.warranty_until, t.intake_batch_id, b.batch_no AS intake_batch_no, t.remark,
         t.version, t.created_at, t.updated_at
    FROM terminal_devices t
    JOIN asset_categories c ON c.id = t.category_id
    LEFT JOIN departments d ON d.id = t.department_id
    LEFT JOIN suppliers s ON s.id = t.supplier_id
    LEFT JOIN staff st ON st.id = t.responsible_staff_id
    LEFT JOIN terminal_intake_batches b ON b.id = t.intake_batch_id`;

const HISTORY_COLS =
  'id, terminal_device_id, device_version, action, from_status, to_status, operator_id, operator_name, comment, decided_at, created_at, updated_at';

// ---- 读：列表 / 详情 / 履历 ----

export interface TerminalListFilter {
  readonly q?: string;
  readonly deviceType?: string;
  readonly categoryId?: string;
  readonly departmentId?: string;
  readonly status?: string;
  readonly limit: number;
  readonly offset: number;
}

export interface TerminalWhereFilter {
  readonly q?: string;
  readonly deviceType?: string;
  readonly categoryId?: string;
  readonly departmentId?: string;
  readonly status?: string;
}

/** 列表筛选 WHERE 构造（listTerminals / terminalsSummary / listTerminalsForExport 共用，保证列表、合计、导出口径一致）。 */
function buildListWhere(f: TerminalWhereFilter): { clause: string; params: unknown[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown): void => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (f.deviceType !== undefined) add('t.device_type = ?', f.deviceType);
  if (f.categoryId !== undefined) add('t.category_id = ?', f.categoryId);
  if (f.departmentId !== undefined) add('t.department_id = ?', f.departmentId);
  if (f.status !== undefined) add('t.status = ?', f.status);
  if (f.q !== undefined && f.q.trim() !== '') {
    params.push(`%${escapeLike(f.q)}%`);
    const idx = params.length;
    where.push(`(t.asset_code ILIKE $${idx} OR t.name ILIKE $${idx} OR t.hostname ILIKE $${idx} OR t.ip_address ILIKE $${idx} OR t.mac_address ILIKE $${idx} OR t.model ILIKE $${idx} OR t.serial_no ILIKE $${idx})`);
  }
  return { clause: where.length > 0 ? `WHERE ${where.join(' AND ')}` : '', params };
}

export async function listTerminals(db: Db, f: TerminalListFilter): Promise<{ rows: TerminalDeviceRow[]; total: number }> {
  const { clause, params } = buildListWhere(f);
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM terminal_devices t ${clause}`, params);
  const res = await db.query<TerminalDeviceRow>(
    `${DEVICE_SELECT} ${clause} ORDER BY t.updated_at DESC, t.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

/**
 * CSV 导出：与 listTerminals 相同筛选与排序（updated_at DESC, id DESC），不分页；返回全量设备行（含关联名称）。
 * 与列表/合计条共用 buildListWhere，保证「列表看到什么、导出就是什么」口径一致。
 */
export async function listTerminalsForExport(db: Db, f: TerminalWhereFilter): Promise<TerminalDeviceRow[]> {
  const { clause, params } = buildListWhere(f);
  const res = await db.query<TerminalDeviceRow>(`${DEVICE_SELECT} ${clause} ORDER BY t.updated_at DESC, t.id DESC`, params);
  return res.rows;
}

export interface TerminalSummary {
  readonly total: number;
  readonly activeCount: number;
  readonly totalAmount: string;
}

/** 列表合计条（与 listTerminals 同筛选）：总条数 / 非处置（status <> 'disposed'）台数 / 采购金额合计。 */
export async function terminalsSummary(db: Db, f: Omit<TerminalListFilter, 'limit' | 'offset'>): Promise<TerminalSummary> {
  const { clause, params } = buildListWhere(f);
  const res = await db.query<{ total: number; active_count: number; total_amount: string }>(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE t.status <> 'disposed')::int AS active_count,
            COALESCE(sum(t.purchase_amount), 0)::text AS total_amount
       FROM terminal_devices t ${clause}`,
    params,
  );
  const row = res.rows[0];
  return { total: row?.total ?? 0, activeCount: row?.active_count ?? 0, totalAmount: row?.total_amount ?? '0' };
}

export async function findTerminalById(db: Db, id: string): Promise<TerminalDeviceRow | undefined> {
  const res = await db.query<TerminalDeviceRow>(`${DEVICE_SELECT} WHERE t.id = $1`, [id]);
  return res.rows[0];
}

export async function listTerminalHistory(db: Db, deviceId: string): Promise<TerminalHistoryRow[]> {
  const res = await db.query<TerminalHistoryRow>(
    `SELECT ${HISTORY_COLS} FROM terminal_devices_history WHERE terminal_device_id = $1 ORDER BY decided_at ASC, id ASC`,
    [deviceId],
  );
  return res.rows;
}

/** 批次关联设备数（供批次取消时判断是否已挂设备；也用于批次详情列出设备）。 */
export async function countDevicesByBatch(db: Db, batchId: string): Promise<number> {
  const res = await db.query<{ c: string }>('SELECT count(*)::text AS c FROM terminal_devices WHERE intake_batch_id = $1', [batchId]);
  return Number(res.rows[0]?.c ?? 0);
}

export async function listDevicesByBatch(db: Db, batchId: string): Promise<TerminalDeviceRow[]> {
  const res = await db.query<TerminalDeviceRow>(`${DEVICE_SELECT} WHERE t.intake_batch_id = $1 ORDER BY t.asset_code ASC, t.id ASC`, [batchId]);
  return res.rows;
}

/** 设备下拉选项（新建变动单用）：按资产编码排序，只列未处置/未报废。 */
export async function listDeviceOptions(db: Db): Promise<Array<{ id: string; name: string; asset_code: string }>> {
  const res = await db.query<{ id: string; name: string; asset_code: string }>(
    `SELECT id, name, asset_code FROM terminal_devices WHERE status NOT IN ('retired', 'disposed') ORDER BY asset_code ASC, id ASC LIMIT 500`,
  );
  return res.rows;
}

/** 变动单/盘点用的全部未处置（活跃）设备。 */
export async function listActiveDevices(db: Db, departmentId?: string): Promise<TerminalDeviceRow[]> {
  const params: unknown[] = [];
  const where: string[] = ["t.status NOT IN ('retired', 'disposed')"];
  if (departmentId !== undefined) {
    params.push(departmentId);
    where.push(`t.department_id = $${params.length}`);
  }
  const res = await db.query<TerminalDeviceRow>(
    `${DEVICE_SELECT} WHERE ${where.join(' AND ')} ORDER BY t.asset_code ASC, t.id ASC`,
    params,
  );
  return res.rows;
}

/** 分类校验：必须 ledger_type='terminal' 且启用。 */
export async function findTerminalCategory(db: Db, categoryId: string): Promise<{ id: string; name: string } | undefined> {
  const res = await db.query<{ id: string; name: string }>(
    `SELECT id, name FROM asset_categories WHERE id = $1 AND ledger_type = 'terminal' AND is_active = true`,
    [categoryId],
  );
  return res.rows[0];
}

// ---- 读：表单下拉选项（仅启用中的基础档案） ----

export async function listCategoryOptions(db: Db): Promise<OptionRow[]> {
  const res = await db.query<OptionRow>(`SELECT id, name FROM asset_categories WHERE is_active = true AND ledger_type = 'terminal' ORDER BY sort_order ASC, id ASC`);
  return res.rows;
}

export async function listDepartmentOptions(db: Db): Promise<OptionRow[]> {
  const res = await db.query<OptionRow>(`SELECT id, name FROM departments WHERE is_active = true ORDER BY sort_order ASC, id ASC`);
  return res.rows;
}

export async function listSupplierOptions(db: Db): Promise<OptionRow[]> {
  const res = await db.query<OptionRow>(`SELECT id, name FROM suppliers WHERE is_active = true ORDER BY code ASC, id ASC`);
  return res.rows;
}

export async function listStaffOptions(db: Db): Promise<OptionRow[]> {
  const res = await db.query<OptionRow>(`SELECT id, name FROM staff WHERE is_active = true ORDER BY employee_no ASC, id ASC`);
  return res.rows;
}

/** 草稿批次选项（新增/编辑设备选择 intakeBatchId；仅 draft 批次可挂设备）。 */
export async function listDraftBatchOptions(db: Db): Promise<OptionRow[]> {
  const res = await db.query<OptionRow>(`SELECT id, batch_no AS name FROM terminal_intake_batches WHERE status = 'draft' ORDER BY intake_date DESC, id DESC`);
  return res.rows;
}

// ---- 写（runCommand 事务内） ----

export interface InsertTerminalInput {
  readonly id: string;
  readonly assetCode: string;
  readonly name: string;
  readonly categoryId: string;
  readonly departmentId: string | null;
  readonly supplierId: string | null;
  readonly responsibleStaffId: string | null;
  readonly deviceType: string;
  readonly hostname: string;
  readonly ipAddress: string;
  readonly macAddress: string;
  readonly osName: string;
  readonly spec: string;
  readonly model: string;
  readonly serialNo: string;
  readonly manufacturer: string;
  readonly status: string;
  readonly location: string;
  readonly purchaseAmount: string | null;
  readonly purchasedAt: string | null;
  readonly warrantyUntil: string | null;
  readonly intakeBatchId: string | null;
  readonly remark: string;
}

export async function insertTerminal(client: pg.PoolClient, i: InsertTerminalInput): Promise<TerminalDeviceRow> {
  const res = await client.query<TerminalDeviceRow>(
    `INSERT INTO terminal_devices
       (id, asset_code, name, category_id, department_id, supplier_id, responsible_staff_id,
        device_type, hostname, ip_address, mac_address, os_name, spec, model, serial_no, manufacturer,
        status, location, purchase_amount, purchased_at, warranty_until, intake_batch_id, remark, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19::numeric, $20::timestamptz, $21::timestamptz, $22, $23, 1)
     RETURNING id, asset_code, name, category_id, department_id, supplier_id, responsible_staff_id,
               device_type, hostname, ip_address, mac_address, os_name, spec, model, serial_no, manufacturer,
               status, location, purchase_amount::text AS purchase_amount, purchased_at, warranty_until,
               intake_batch_id, remark, version, created_at, updated_at`,
    [
      i.id, i.assetCode, i.name, i.categoryId, i.departmentId, i.supplierId, i.responsibleStaffId,
      i.deviceType, i.hostname, i.ipAddress, i.macAddress, i.osName, i.spec, i.model, i.serialNo, i.manufacturer,
      i.status, i.location, i.purchaseAmount, i.purchasedAt, i.warrantyUntil, i.intakeBatchId, i.remark,
    ],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertTerminal returned no row');
  return row;
}

export interface TerminalFieldsInput {
  readonly name: string;
  readonly categoryId: string;
  readonly departmentId: string | null;
  readonly supplierId: string | null;
  readonly responsibleStaffId: string | null;
  readonly deviceType: string;
  readonly hostname: string;
  readonly ipAddress: string;
  readonly macAddress: string;
  readonly osName: string;
  readonly spec: string;
  readonly model: string;
  readonly serialNo: string;
  readonly manufacturer: string;
  readonly status: string;
  readonly location: string;
  readonly purchaseAmount: string | null;
  readonly purchasedAt: string | null;
  readonly warrantyUntil: string | null;
  readonly intakeBatchId: string | null;
  readonly remark: string;
}

/** 终端设备公共字段 UPDATE 片段（配合 tx.updateWithVersion：$1=id、$2=expectedVersion，业务列从 $3 开始）。 */
export function terminalFieldsSet(f: TerminalFieldsInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `name = $${s}, category_id = $${s + 1}, department_id = $${s + 2}, supplier_id = $${s + 3}, responsible_staff_id = $${s + 4},
      device_type = $${s + 5}, hostname = $${s + 6}, ip_address = $${s + 7}, mac_address = $${s + 8}, os_name = $${s + 9}, spec = $${s + 10},
      model = $${s + 11}, serial_no = $${s + 12}, manufacturer = $${s + 13}, status = $${s + 14}, location = $${s + 15},
      purchase_amount = $${s + 16}::numeric, purchased_at = $${s + 17}::timestamptz, warranty_until = $${s + 18}::timestamptz,
      intake_batch_id = $${s + 19}, remark = $${s + 20}`,
    params: [
      f.name, f.categoryId, f.departmentId, f.supplierId, f.responsibleStaffId,
      f.deviceType, f.hostname, f.ipAddress, f.macAddress, f.osName, f.spec,
      f.model, f.serialNo, f.manufacturer, f.status, f.location,
      f.purchaseAmount, f.purchasedAt, f.warrantyUntil, f.intakeBatchId, f.remark,
    ],
  };
}

/** 变动单批准后的设备字段更新片段（expectedVersion 仍为 $2，业务列从 $3 开始；只写发生变化的字段）。 */
export function devicePatchSet(patch: {
  departmentId?: string | null;
  responsibleStaffId?: string | null;
  status?: string;
}, startIndex = 3): { setSql: string; params: unknown[] } {
  const cols: string[] = [];
  const params: unknown[] = [];
  if (patch.departmentId !== undefined) {
    params.push(patch.departmentId);
    cols.push(`department_id = $${startIndex + params.length - 1}`);
  }
  if (patch.responsibleStaffId !== undefined) {
    params.push(patch.responsibleStaffId);
    cols.push(`responsible_staff_id = $${startIndex + params.length - 1}`);
  }
  if (patch.status !== undefined) {
    params.push(patch.status);
    cols.push(`status = $${startIndex + params.length - 1}`);
  }
  if (cols.length === 0) cols.push(`remark = remark`);
  return { setSql: cols.join(', '), params };
}

export interface InsertHistoryInput {
  readonly deviceId: string;
  readonly deviceVersion: number;
  readonly action: string;
  readonly fromStatus: string | null;
  readonly toStatus: string;
  readonly operatorId: string;
  readonly operatorName: string;
  readonly comment: string;
}

export async function insertTerminalHistory(client: pg.PoolClient, h: InsertHistoryInput): Promise<void> {
  await client.query(
    `INSERT INTO terminal_devices_history
       (terminal_device_id, device_version, action, from_status, to_status, operator_id, operator_name, comment)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [h.deviceId, h.deviceVersion, h.action, h.fromStatus, h.toStatus, h.operatorId, h.operatorName, h.comment],
  );
}

export { dateOnly };
