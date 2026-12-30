/**
 * lifecycle 写命令（三）：借用/应急调配（含 loan_extension 审批单号与流转日志）、备件目录/库存/出入库流水
 * （出库库存不足 422 LIFECYCLE_STOCK_INSUFFICIENT）。
 */
import { runCommand } from '../../kernel/command.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  LIFECYCLE_COMMANDS,
  LIFECYCLE_ENTITIES,
  LIFECYCLE_ID_PREFIX,
  LIFECYCLE_LOAN_TRANSITIONS,
  type LifecycleLoanAction,
  type LifecycleLoanStatus,
} from './constants.js';
import * as ops from './repository-ops.js';
import * as parts from './repository-parts.js';
import { baseCtx, duplicateCode, invalidTransition, newId, recordNotFound, stockInsufficient, validationError, versionConflict, withPgErrors } from './command-kit.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { CreateLoanBody, CreateMovementBody, CreateSparePartBody, LifecycleActionBody, LoanExtendBody, LoanLoanBody, LoanReturnBody, UpdateSparePartBody } from './schema.js';

// ---------------- 借用 / 应急调配 ----------------

export async function createLoan(deps: () => CommandDeps, p: RequestPrincipal, b: CreateLoanBody, c: RequestCtx): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    {
      ...baseCtx(p, c), equipmentId: b.equipmentId, fromDepartmentId: b.fromDepartmentId ?? null, toDepartmentId: b.toDepartmentId ?? null,
      borrowerName: b.borrowerName, borrowerPhone: b.borrowerPhone, reason: b.reason, loanedOn: b.loanedOn ?? null, dueOn: b.dueOn, approvalId: b.approvalId ?? null,
    },
    {
      name: LIFECYCLE_COMMANDS.LOAN_CREATE,
      async execute(tx, cmd) {
        const id = newId(LIFECYCLE_ID_PREFIX.LOAN);
        await withPgErrors(() =>
          ops.insertLoan(tx.client, {
            id, equipmentId: cmd.equipmentId, fromDepartmentId: cmd.fromDepartmentId, toDepartmentId: cmd.toDepartmentId,
            borrowerName: cmd.borrowerName, borrowerPhone: cmd.borrowerPhone, reason: cmd.reason, loanedOn: cmd.loanedOn,
            dueOn: cmd.dueOn, approvalId: cmd.approvalId, createdBy: p.userId,
          }),
        );
        await ops.insertLoanEvent(tx.client, {
          loanId: id, loanVersion: 1, action: 'create', fromStatus: null, toStatus: 'pending',
          operatorId: p.userId, operatorName: p.displayName, comment: '',
        });
        await tx.audit({ action: LIFECYCLE_COMMANDS.LOAN_CREATE, entity: LIFECYCLE_ENTITIES.LOAN, entityId: id, entityVersion: 1, summary: '创建借用/调配单' });
        await tx.outbox({ eventType: 'lifecycle.loan.created', entity: LIFECYCLE_ENTITIES.LOAN, entityId: id, entityVersion: 1, payload: { equipmentId: cmd.equipmentId } });
        return { id, version: 1 };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

interface LoanTransitionSpec {
  readonly action: LifecycleLoanAction;
  readonly command: string;
  readonly from: readonly LifecycleLoanStatus[];
  readonly to: LifecycleLoanStatus;
  readonly summary: string;
  readonly invalidMessage: string;
  readonly fields: (locked: ops.LoanRow, cmd: { loanedOn: string | null; returnedOn: string | null; dueOn: string | null; approvalId: string | null; note: string }) => { setSql: string; params: unknown[] };
  readonly loanedOn?: string;
  readonly returnedOn?: string;
  readonly dueOn?: string;
  readonly approvalId?: string | null;
  readonly note?: string;
}

async function loanTransition(
  deps: () => CommandDeps,
  p: RequestPrincipal,
  id: string,
  expectedVersion: number,
  c: RequestCtx,
  t: LoanTransitionSpec,
): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    {
      ...baseCtx(p, c), loanId: id, expectedVersion, action: t.action, note: t.note ?? '',
      loanedOn: t.loanedOn ?? null, returnedOn: t.returnedOn ?? null, dueOn: t.dueOn ?? null, approvalId: t.approvalId ?? null,
    },
    {
      name: t.command,
      async execute(tx, cmd) {
        const locked = await tx.lockById<ops.LoanRow>('lifecycle_loans', cmd.loanId);
        if (!locked) throw recordNotFound('借用/调配单不存在');
        if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
        if (!LIFECYCLE_LOAN_TRANSITIONS[locked.status as LifecycleLoanStatus]?.includes(t.to) || !t.from.includes(locked.status as LifecycleLoanStatus)) {
          throw invalidTransition(t.invalidMessage);
        }
        const fields = t.fields(locked, cmd);
        const v = await withPgErrors(() => tx.updateWithVersion('lifecycle_loans', cmd.loanId, locked.version, fields.setSql, fields.params));
        await ops.insertLoanEvent(tx.client, {
          loanId: cmd.loanId, loanVersion: v, action: t.action, fromStatus: locked.status, toStatus: t.to,
          operatorId: p.userId, operatorName: p.displayName, comment: cmd.note,
        });
        await tx.audit({ action: t.command, entity: LIFECYCLE_ENTITIES.LOAN, entityId: cmd.loanId, entityVersion: v, summary: t.summary, detail: { fromStatus: locked.status, toStatus: t.to, action: t.action } });
        await tx.outbox({ eventType: `lifecycle.loan.${t.to}`, entity: LIFECYCLE_ENTITIES.LOAN, entityId: cmd.loanId, entityVersion: v, payload: { fromStatus: locked.status, toStatus: t.to } });
        return { id: cmd.loanId, version: v };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

export function approveLoan(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: LifecycleActionBody, c: RequestCtx): Promise<CommandResultRef> {
  return loanTransition(deps, p, id, b.expectedVersion, c, {
    action: 'approve', command: LIFECYCLE_COMMANDS.LOAN_APPROVE, from: ['pending'], to: 'approved',
    summary: '批准借用', invalidMessage: '仅待审批借用单可批准', fields: () => ops.loanStatusFieldsSet('approved'), note: b.note,
  });
}
export function loanOut(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: LoanLoanBody, c: RequestCtx): Promise<CommandResultRef> {
  return loanTransition(deps, p, id, b.expectedVersion, c, {
    action: 'loan', command: LIFECYCLE_COMMANDS.LOAN_LOAN, from: ['approved'], to: 'loaned',
    summary: '确认借出', invalidMessage: '仅已批准借用单可确认借出',
    fields: (_l, cmd) => ops.loanLoanFieldsSet(cmd.loanedOn ?? ''), loanedOn: b.loanedOn, note: b.note,
  });
}
export function returnLoan(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: LoanReturnBody, c: RequestCtx): Promise<CommandResultRef> {
  return loanTransition(deps, p, id, b.expectedVersion, c, {
    action: 'return', command: LIFECYCLE_COMMANDS.LOAN_RETURN, from: ['loaned', 'overdue'], to: 'returned',
    summary: '归还入库', invalidMessage: '仅借用中/已逾期借用单可归还',
    fields: (_l, cmd) => ops.loanReturnFieldsSet(cmd.returnedOn ?? ''), returnedOn: b.returnedOn, note: b.note,
  });
}
export function extendLoan(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: LoanExtendBody, c: RequestCtx): Promise<CommandResultRef> {
  return loanTransition(deps, p, id, b.expectedVersion, c, {
    action: 'extend', command: LIFECYCLE_COMMANDS.LOAN_EXTEND, from: ['approved', 'loaned', 'overdue'], to: 'overdue',
    summary: '借用延期', invalidMessage: '仅已批准/借用中/已逾期借用单可延期',
    fields: (locked, cmd) => {
      if (cmd.dueOn !== null && cmd.dueOn < (typeof locked.due_on === 'string' ? locked.due_on.slice(0, 10) : String(locked.due_on).slice(0, 10))) {
        throw validationError('延期后的到期日不得早于当前到期日', 'dueOn');
      }
      return ops.loanExtendFieldsSet(cmd.dueOn ?? '', cmd.approvalId);
    },
    dueOn: b.dueOn, approvalId: b.approvalId ?? null, note: b.note,
  });
}
export function cancelLoan(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: LifecycleActionBody, c: RequestCtx): Promise<CommandResultRef> {
  return loanTransition(deps, p, id, b.expectedVersion, c, {
    action: 'cancel', command: LIFECYCLE_COMMANDS.LOAN_CANCEL, from: ['pending', 'approved'], to: 'cancelled',
    summary: '取消借用', invalidMessage: '仅待审批/已批准借用单可取消', fields: () => ops.loanStatusFieldsSet('cancelled'), note: b.note,
  });
}

// ---------------- 备件目录 / 库存 ----------------

export async function createSparePart(deps: () => CommandDeps, p: RequestPrincipal, b: CreateSparePartBody, c: RequestCtx): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    {
      ...baseCtx(p, c), code: b.code, name: b.name, specification: b.specification, unit: b.unit, category: b.category,
      safetyStock: b.safetyStock, unitPrice: b.unitPrice, status: b.status, note: b.note, location: b.location,
    },
    {
      name: LIFECYCLE_COMMANDS.PART_CREATE,
      async execute(tx, cmd) {
        const id = newId(LIFECYCLE_ID_PREFIX.SPARE_PART);
        await withPgErrors(
          () =>
            parts.insertSparePart(tx.client, {
              id, code: cmd.code, name: cmd.name, specification: cmd.specification, unit: cmd.unit, category: cmd.category,
              safetyStock: cmd.safetyStock, unitPrice: cmd.unitPrice, status: cmd.status, note: cmd.note, location: cmd.location, createdBy: p.userId,
            }),
          `备件编码「${cmd.code}」已存在`,
        );
        await tx.audit({ action: LIFECYCLE_COMMANDS.PART_CREATE, entity: LIFECYCLE_ENTITIES.SPARE_PART, entityId: id, entityVersion: 1, summary: `新建备件 ${cmd.code}` });
        await tx.outbox({ eventType: 'lifecycle.spare_part.created', entity: LIFECYCLE_ENTITIES.SPARE_PART, entityId: id, entityVersion: 1 });
        return { id, version: 1 };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

export async function updateSparePart(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: UpdateSparePartBody, c: RequestCtx): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    {
      ...baseCtx(p, c), partId: id, expectedVersion: b.expectedVersion, code: b.code, name: b.name, specification: b.specification, unit: b.unit,
      category: b.category, safetyStock: b.safetyStock, unitPrice: b.unitPrice, status: b.status, note: b.note, location: b.location,
    },
    {
      name: LIFECYCLE_COMMANDS.PART_UPDATE,
      async execute(tx, cmd) {
        const locked = await tx.lockById<parts.SparePartRow>('lifecycle_spare_parts', cmd.partId);
        if (!locked) throw recordNotFound('备件不存在');
        if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
        const f = parts.sparePartFieldsSet({
          code: cmd.code, name: cmd.name, specification: cmd.specification, unit: cmd.unit, category: cmd.category,
          safetyStock: cmd.safetyStock, unitPrice: cmd.unitPrice, status: cmd.status, note: cmd.note,
        });
        const v = await withPgErrors(() => tx.updateWithVersion('lifecycle_spare_parts', cmd.partId, locked.version, f.setSql, f.params), `备件编码「${cmd.code}」已存在`);
        await parts.updateStockLocation(tx.client, cmd.partId, cmd.location);
        await tx.audit({ action: LIFECYCLE_COMMANDS.PART_UPDATE, entity: LIFECYCLE_ENTITIES.SPARE_PART, entityId: cmd.partId, entityVersion: v, summary: '编辑备件' });
        await tx.outbox({ eventType: 'lifecycle.spare_part.updated', entity: LIFECYCLE_ENTITIES.SPARE_PART, entityId: cmd.partId, entityVersion: v });
        return { id: cmd.partId, version: v };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

export async function setSparePartStatus(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: { expectedVersion: number; status?: string; _idempotencyKey?: string }, c: RequestCtx): Promise<CommandResultRef> {
  const status = b.status ?? 'active';
  const res = await runCommand(
    deps(),
    { ...baseCtx(p, c), partId: id, expectedVersion: b.expectedVersion, status },
    {
      name: LIFECYCLE_COMMANDS.PART_STATUS,
      async execute(tx, cmd) {
        const locked = await tx.lockById<parts.SparePartRow>('lifecycle_spare_parts', cmd.partId);
        if (!locked) throw recordNotFound('备件不存在');
        if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
        if (locked.status === cmd.status) throw invalidTransition(cmd.status === 'active' ? '备件已处于启用状态' : '备件已处于停用状态');
        const f = { setSql: 'status = $3', params: [cmd.status] };
        const v = await tx.updateWithVersion('lifecycle_spare_parts', cmd.partId, locked.version, f.setSql, f.params);
        await tx.audit({ action: LIFECYCLE_COMMANDS.PART_STATUS, entity: LIFECYCLE_ENTITIES.SPARE_PART, entityId: cmd.partId, entityVersion: v, summary: cmd.status === 'active' ? '启用备件' : '停用备件', detail: { fromStatus: locked.status, toStatus: cmd.status } });
        await tx.outbox({ eventType: `lifecycle.spare_part.${cmd.status === 'active' ? 'activated' : 'deactivated'}`, entity: LIFECYCLE_ENTITIES.SPARE_PART, entityId: cmd.partId, entityVersion: v });
        return { id: cmd.partId, version: v };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

/** 出入库/盘点调整：行锁库存，出库校验可用量（不足 422 LIFECYCLE_STOCK_INSUFFICIENT），写入流水 + 审计 + outbox。 */
export async function createMovement(deps: () => CommandDeps, p: RequestPrincipal, partId: string, b: CreateMovementBody, c: RequestCtx): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    { ...baseCtx(p, c), partId, expectedVersion: b.expectedVersion, movementType: b.movementType, quantity: b.quantity, refType: b.refType, refId: b.refId, remark: b.remark },
    {
      name: LIFECYCLE_COMMANDS.PART_MOVEMENT,
      async execute(tx, cmd) {
        const part = await tx.lockById<parts.SparePartRow>('lifecycle_spare_parts', cmd.partId);
        if (!part) throw recordNotFound('备件不存在');
        const stock = await parts.lockStock(tx.client, cmd.partId);
        if (!stock) throw recordNotFound('备件库存记录不存在');
        if (stock.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
        const before = stock.quantity;
        let after: number;
        if (cmd.movementType === 'in') after = before + cmd.quantity;
        else if (cmd.movementType === 'out') {
          if (cmd.quantity > before) throw stockInsufficient(before, cmd.quantity);
          after = before - cmd.quantity;
        } else {
          // adjust：quantity 为目标库存量（盘点后数量）
          after = cmd.quantity;
        }
        let stockVersion: number;
        try {
          stockVersion = await parts.updateStockQuantity(tx.client, cmd.partId, stock.version, after);
        } catch (err) {
          if (err instanceof Error && err.message === 'stock_version_conflict') throw versionConflict(cmd.expectedVersion);
          throw err;
        }
        const movementId = await parts.insertMovement(tx.client, {
          partId: cmd.partId, movementType: cmd.movementType, quantity: cmd.movementType === 'adjust' ? Math.abs(after - before) || 0 : cmd.quantity,
          stockBefore: before, stockAfter: after, refType: cmd.refType, refId: cmd.refId, remark: cmd.remark,
          operatorId: p.userId, operatorName: p.displayName,
        });
        await tx.audit({
          action: LIFECYCLE_COMMANDS.PART_MOVEMENT, entity: LIFECYCLE_ENTITIES.MOVEMENT, entityId: movementId, entityVersion: 1,
          summary: `备件${cmd.movementType === 'in' ? '入库' : cmd.movementType === 'out' ? '出库' : '盘点调整'}`, detail: { partId: cmd.partId, stockBefore: before, stockAfter: after, stockVersion },
        });
        await tx.outbox({ eventType: 'lifecycle.spare_part.moved', entity: LIFECYCLE_ENTITIES.SPARE_PART, entityId: cmd.partId, entityVersion: stockVersion, payload: { movementId, movementType: cmd.movementType, stockAfter: after } });
        return { id: movementId, partId: cmd.partId };
      },
      serializeResult: (r) => ({ id: r.id }),
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

export { duplicateCode };
