/**
 * terminals SSR 服务方法（挂在 TerminalsService.prototype 上，由 service.ts 导入注册）：
 * 读 repository + page-model/vm-* 预计算 VM；写委托 commands（save*Form 复用 API 写方法）。
 * 模板只展示；构造不访问 DB。
 */
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import { hasPermission, PERMISSIONS } from '../../shared/rbac.js';
import * as repo from './repository.js';
import { parseIntakeRows } from './schema.js';
import { formatMoney, toBatchView, toChangeView, toHistoryView, toTerminalView, statusLabel as deviceStatusLabel, deviceTypeLabel } from './view-model.js';
import { buildDeviceDetailVm, buildDeviceForm, buildDeviceListVm } from './page-model.js';
import { buildBatchDetailVm, buildBatchForm, buildBatchListVm, buildChangeDetailVm, buildChangeForm, buildChangeListVm, buildInventoryDetailVm, buildInventoryForm, buildInventoryListVm } from './page-model-ops.js';
import type { SsrHost, TerminalsServiceSsr, RequestCtx } from './ssr-types.js';

function terminalNotFound(): AppError {
  return new AppError(ERROR_CODES.TERMINAL_NOT_FOUND, HTTP_STATUS.notFound, '终端设备不存在');
}
function batchNotFound(): AppError {
  return new AppError(ERROR_CODES.TERMINAL_BATCH_NOT_FOUND, HTTP_STATUS.notFound, '验收入库批次不存在');
}
function changeNotFound(): AppError {
  return new AppError(ERROR_CODES.TERMINAL_CHANGE_NOT_FOUND, HTTP_STATUS.notFound, '终端变动单不存在');
}
function badRequest(message: string): AppError {
  return new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, message);
}

function makeSsrKey(): string {
  return `ssr-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

export const ssrMethods: TerminalsServiceSsr = {
  async options(this: SsrHost) {
    const db = this.db();
    const [categories, departments, suppliers, staff, draftBatches, devices] = await Promise.all([
      repo.listCategoryOptions(db),
      repo.listDepartmentOptions(db),
      repo.listSupplierOptions(db),
      repo.listStaffOptions(db),
      repo.listDraftBatchOptions(db),
      repo.listDeviceOptions(db),
    ]);
    return { categories, departments, suppliers, staff, draftBatches, devices };
  },

  async optionsLight(this: SsrHost) {
    const db = this.db();
    const [departments, suppliers, staff] = await Promise.all([
      repo.listDepartmentOptions(db),
      repo.listSupplierOptions(db),
      repo.listStaffOptions(db),
    ]);
    return { departments, suppliers, staff };
  },

  async batchIntakeForm(this: SsrHost, principal, id, form, ctx = {}) {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const parsed = parseIntakeRows(form.rowsText);
    if (!parsed.ok) {
      const first = parsed.errors[0]!;
      throw badRequest(first.line > 0 ? `第 ${first.line} 行：${first.message}` : first.message);
    }
    return this.intakeBatch(principal, id, { rows: parsed.rows, expectedVersion: form.expectedVersion }, c);
  },

  async deviceListPage(this: SsrHost, principal, query) {
    const filter = { q: query.q, deviceType: query.deviceType, categoryId: query.categoryId, departmentId: query.departmentId, status: query.status };
    const [list, opts, sum] = await Promise.all([
      this.list({ ...filter, page: query.page, pageSize: query.pageSize }),
      this.options(),
      this.terminalsSummary(filter),
    ]);
    const canWrite = hasPermission(principal, PERMISSIONS.TERMINAL_WRITE);
    return {
      ...buildDeviceListVm({ rows: list.items, total: list.total, filter, page: query.page, pageSize: query.pageSize, opts, canWrite, principalName: principal.displayName, summary: sum }),
      canWrite,
      principalName: principal.displayName,
    };
  },

  async deviceNewPage(this: SsrHost, principal) {
    const opts = await this.options();
    const canWrite = hasPermission(principal, PERMISSIONS.TERMINAL_WRITE);
    return { form: buildDeviceForm('create', null, opts, makeSsrKey()), canWrite, principalName: principal.displayName };
  },

  async deviceEditPage(this: SsrHost, principal, id) {
    const db = this.db();
    const row = await repo.findTerminalById(db, id);
    if (!row) throw terminalNotFound();
    const device = toTerminalView(row);
    const opts = await this.options();
    return {
      form: buildDeviceForm('edit', device, opts, makeSsrKey()),
      canWrite: hasPermission(principal, PERMISSIONS.TERMINAL_WRITE),
      principalName: principal.displayName,
    };
  },

  async deviceDetailPage(this: SsrHost, principal, id) {
    const db = this.db();
    const row = await repo.findTerminalById(db, id);
    if (!row) throw terminalNotFound();
    const device = toTerminalView(row);
    const history = (await repo.listTerminalHistory(db, id)).map(toHistoryView);
    const canWrite = hasPermission(principal, PERMISSIONS.TERMINAL_WRITE);
    const vm = buildDeviceDetailVm({ device, history, canWrite, amountLabel: formatMoney(device.purchaseAmount), key: makeSsrKey() });
    return { ...vm, canWrite, principalName: principal.displayName };
  },

  async saveDeviceForm(this: SsrHost, principal, form, opts, ctx = {}) {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const common = {
      name: form.name,
      categoryId: form.categoryId,
      departmentId: form.departmentId === '' ? null : form.departmentId,
      supplierId: form.supplierId === '' ? null : form.supplierId,
      responsibleStaffId: form.responsibleStaffId === '' ? null : form.responsibleStaffId,
      deviceType: form.deviceType,
      hostname: form.hostname.trim().toLowerCase(),
      ipAddress: form.ipAddress,
      macAddress: form.macAddress.trim().toUpperCase(),
      osName: form.osName,
      spec: form.spec,
      model: form.model,
      serialNo: form.serialNo,
      manufacturer: form.manufacturer,
      status: form.status,
      location: form.location,
      purchaseAmount: form.purchaseAmount === '' ? null : form.purchaseAmount,
      purchasedAt: form.purchasedAt === '' ? null : form.purchasedAt,
      warrantyUntil: form.warrantyUntil === '' ? null : form.warrantyUntil,
      intakeBatchId: form.intakeBatchId === '' ? null : form.intakeBatchId,
      remark: form.remark,
    };
    if (opts.id !== undefined) {
      if (opts.expectedVersion === undefined) throw badRequest('缺少 expectedVersion');
      return this.update(principal, opts.id, { expectedVersion: opts.expectedVersion, ...common, comment: form.comment }, c);
    }
    if (!form.assetCode) throw badRequest('请填写资产编码');
    return this.create(principal, { assetCode: form.assetCode, ...common }, c);
  },

  async batchListPage(this: SsrHost, principal, query) {
    const filter = { q: query.q, status: query.status };
    const list = await this.listBatches({ ...filter, page: query.page, pageSize: query.pageSize });
    const canWrite = hasPermission(principal, PERMISSIONS.TERMINAL_WRITE);
    return { ...buildBatchListVm({ rows: list.items, total: list.total, filter, page: query.page, pageSize: query.pageSize, canWrite, principalName: principal.displayName }), canWrite, principalName: principal.displayName };
  },

  async batchNewPage(this: SsrHost, principal) {
    const opts = await this.optionsLight();
    return { form: buildBatchForm(opts, makeSsrKey()), canWrite: hasPermission(principal, PERMISSIONS.TERMINAL_WRITE), principalName: principal.displayName };
  },

  async batchDetailPage(this: SsrHost, principal, id) {
    const db = this.db();
    const row = await repo.findBatchById(db, id);
    if (!row) throw batchNotFound();
    const batch = toBatchView(row);
    const devices = (await repo.listDevicesByBatch(db, id)).map((d) => ({
      id: d.id,
      assetCode: d.asset_code,
      name: d.name,
      statusLabel: deviceStatusLabel(d.status),
      deviceTypeLabel: deviceTypeLabel(d.device_type),
    }));
    const canWrite = hasPermission(principal, PERMISSIONS.TERMINAL_WRITE);
    return { ...buildBatchDetailVm({ batch, devices, canWrite, key: makeSsrKey() }), canWrite, principalName: principal.displayName };
  },

  async saveBatchForm(this: SsrHost, principal, form, ctx = {}) {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    return this.createBatch(principal, {
      batchNo: form.batchNo,
      supplierId: form.supplierId === '' ? null : form.supplierId,
      departmentId: form.departmentId === '' ? null : form.departmentId,
      intakeDate: form.intakeDate,
      remark: form.remark,
    }, c);
  },

  async changeListPage(this: SsrHost, principal, query) {
    const filter = { q: query.q, changeType: query.changeType, status: query.status, deviceId: query.deviceId };
    const list = await this.listChanges({ ...filter, page: query.page, pageSize: query.pageSize });
    const canWrite = hasPermission(principal, PERMISSIONS.TERMINAL_WRITE);
    return { ...buildChangeListVm({ rows: list.items, total: list.total, filter, page: query.page, pageSize: query.pageSize, canWrite, principalName: principal.displayName }), canWrite, principalName: principal.displayName };
  },

  async changeNewPage(this: SsrHost, principal, preselectDeviceId) {
    const opts = await this.options();
    return {
      form: buildChangeForm({ departments: opts.departments, staff: opts.staff, devices: opts.devices, ...(preselectDeviceId ? { preselectDeviceId } : {}) }, makeSsrKey()),
      canWrite: hasPermission(principal, PERMISSIONS.TERMINAL_WRITE),
      principalName: principal.displayName,
    };
  },

  async changeDetailPage(this: SsrHost, principal, id) {
    const row = await repo.findChangeById(this.db(), id);
    if (!row) throw changeNotFound();
    const change = toChangeView(row);
    const canWrite = hasPermission(principal, PERMISSIONS.TERMINAL_WRITE);
    return { ...buildChangeDetailVm({ change, canWrite, key: makeSsrKey() }), canWrite, principalName: principal.displayName };
  },

  async saveChangeForm(this: SsrHost, principal, form, ctx = {}) {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    return this.createChange(principal, {
      deviceId: form.deviceId,
      changeType: form.changeType,
      toDepartmentId: form.toDepartmentId === '' ? null : form.toDepartmentId,
      toStaffId: form.toStaffId === '' ? null : form.toStaffId,
      reason: form.reason,
    }, c);
  },

  async inventoryListPage(this: SsrHost, principal, query) {
    const filter = { q: query.q, status: query.status, departmentId: query.departmentId };
    const [list, opts] = await Promise.all([
      this.listInventories({ ...filter, page: query.page, pageSize: query.pageSize }),
      this.optionsLight(),
    ]);
    const canWrite = hasPermission(principal, PERMISSIONS.TERMINAL_WRITE);
    return { ...buildInventoryListVm({ rows: list.items, total: list.total, filter, page: query.page, pageSize: query.pageSize, departments: opts.departments, canWrite, principalName: principal.displayName }), canWrite, principalName: principal.displayName };
  },

  async inventoryNewPage(this: SsrHost, principal) {
    const opts = await this.optionsLight();
    return { form: buildInventoryForm(opts, makeSsrKey()), canWrite: hasPermission(principal, PERMISSIONS.TERMINAL_WRITE), principalName: principal.displayName };
  },

  async inventoryDetailPage(this: SsrHost, principal, id) {
    const detail = await this.getInventoryDetail(id);
    const canWrite = hasPermission(principal, PERMISSIONS.TERMINAL_WRITE);
    return { ...buildInventoryDetailVm({ inventory: detail, items: detail.items, canWrite, key: makeSsrKey() }), canWrite, principalName: principal.displayName };
  },

  async saveInventoryForm(this: SsrHost, principal, form, ctx = {}) {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    return this.createInventory(principal, {
      title: form.title,
      departmentId: form.departmentId === '' ? null : form.departmentId,
      remark: form.remark,
    }, c);
  },
};

/** 把 SSR 方法混入 TerminalsService.prototype（构造签名不变；只执行一次；不导入 service.ts，避免循环依赖）。 */
export function installSsrMethods(TerminalsServiceCtor: { prototype: Record<string, unknown> }): void {
  for (const [k, v] of Object.entries(ssrMethods)) TerminalsServiceCtor.prototype[k] = v;
}
