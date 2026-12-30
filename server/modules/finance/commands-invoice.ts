/**
 * finance 写命令（发票登记 / 发票状态动作）：全部走 runCommand。
 * 发票状态机：pending_verification →(verify) verified_pending_payment →(write_off) writing_off →(pay) paid_archived；
 * pending_verification →(reject) rejected →(reopen) pending_verification。
 * paid_archived 为终态只读；rejected 不可编辑，仅可 reopen；仅 pending_verification/rejected 可编辑。
 * 价税：未填税额按 不含税金额 × 税率 计算；未填价税合计按 不含税 + 税额；均已填则校验一致（整数分）。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  FINANCE_COMMANDS,
  INVOICE_ENTITY,
  INVOICE_ID_PREFIX,
  type InvoiceAction,
  type InvoiceStatus,
} from './constants.js';
import * as repo from './repository.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { CreateInvoiceBody, InvoiceStatusBody, UpdateInvoiceBody } from './schema.js';
import {
  baseCtx,
  checkError,
  invalidTransition,
  invoiceNotFound,
  isCheckViolation,
  isForeignKeyViolation,
  isUniqueViolation,
  newId,
  versionConflict,
} from './command-helpers.js';
import { resolveInvoiceAmounts } from './view-model.js';

const STATUS_TRANSITIONS: Record<InvoiceAction, { from: readonly InvoiceStatus[]; to: InvoiceStatus; label: string }> = {
  verify: { from: ['pending_verification'], to: 'verified_pending_payment', label: '核验通过' },
  reject: { from: ['pending_verification'], to: 'rejected', label: '驳回发票' },
  write_off: { from: ['verified_pending_payment'], to: 'writing_off', label: '进入财务核销' },
  pay: { from: ['writing_off'], to: 'paid_archived', label: '确认支付归档' },
  reopen: { from: ['rejected'], to: 'pending_verification', label: '重新提交核验' },
};

function resolveOrThrow(input: {
  amountExclTax: string;
  taxRate: string;
  taxAmount: string | null;
  totalAmount: string | null;
}): { amountExclTax: string; taxRate: string; taxAmount: string; totalAmount: string } {
  const r = resolveInvoiceAmounts(input);
  if (!r.ok) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, r.message, { field: r.field });
  return r.amounts;
}

export class InvoiceCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async create(principal: RequestPrincipal, body: CreateInvoiceBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        direction: body.direction,
        invoiceNo: body.invoiceNo,
        title: body.title,
        contractId: body.contractId,
        amountExclTax: body.amountExclTax,
        taxRate: body.taxRate,
        taxAmount: body.taxAmount,
        totalAmount: body.totalAmount,
        issueDate: body.issueDate,
        remark: body.remark,
      },
      {
        name: FINANCE_COMMANDS.INVOICE_CREATE,
        async execute(tx, cmd) {
          if ((await repo.countInvoiceNo(tx.client, cmd.direction, cmd.invoiceNo)) > 0) {
            throw conflict(ERROR_CODES.CONFLICT, '同方向发票号已存在', { field: 'invoiceNo' });
          }
          if (cmd.contractId && !(await repo.contractExists(tx.client, cmd.contractId))) {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联合同不存在', { field: 'contractId' });
          }
          const amounts = resolveOrThrow({
            amountExclTax: cmd.amountExclTax,
            taxRate: cmd.taxRate,
            taxAmount: cmd.taxAmount,
            totalAmount: cmd.totalAmount,
          });
          const id = newId(INVOICE_ID_PREFIX);
          try {
            await repo.insertInvoice(tx.client, {
              id,
              direction: cmd.direction,
              invoiceNo: cmd.invoiceNo,
              title: cmd.title,
              contractId: cmd.contractId,
              amountExclTax: amounts.amountExclTax,
              taxRate: amounts.taxRate,
              taxAmount: amounts.taxAmount,
              totalAmount: amounts.totalAmount,
              issueDate: cmd.issueDate,
              remark: cmd.remark,
              createdBy: principal.userId,
            });
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '同方向发票号已存在', { field: 'invoiceNo' });
            if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联数据不存在', { field: 'contractId' });
            throw err;
          }
          await tx.audit({
            action: 'finance.invoice.create',
            entity: INVOICE_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '登记发票',
            detail: { direction: cmd.direction, invoiceNo: cmd.invoiceNo, totalAmount: amounts.totalAmount },
          });
          await tx.outbox({
            eventType: 'finance.invoice.created',
            entity: INVOICE_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { direction: cmd.direction, status: 'pending_verification', totalAmount: amounts.totalAmount },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async update(principal: RequestPrincipal, id: string, body: UpdateInvoiceBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        invoiceId: id,
        expectedVersion: body.expectedVersion,
        direction: body.direction,
        invoiceNo: body.invoiceNo,
        title: body.title,
        contractId: body.contractId,
        amountExclTax: body.amountExclTax,
        taxRate: body.taxRate,
        taxAmount: body.taxAmount,
        totalAmount: body.totalAmount,
        issueDate: body.issueDate,
        remark: body.remark,
      },
      {
        name: FINANCE_COMMANDS.INVOICE_UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.InvoiceRow>('finance_invoices', cmd.invoiceId);
          if (!locked) throw invoiceNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status !== 'pending_verification') throw invalidTransition('仅待核验发票可编辑');
          if (
            (cmd.direction !== locked.direction || cmd.invoiceNo !== locked.invoice_no) &&
            (await repo.countInvoiceNo(tx.client, cmd.direction, cmd.invoiceNo, cmd.invoiceId)) > 0
          ) {
            throw conflict(ERROR_CODES.CONFLICT, '同方向发票号已存在', { field: 'invoiceNo' });
          }
          if (cmd.contractId && cmd.contractId !== locked.contract_id && !(await repo.contractExists(tx.client, cmd.contractId))) {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联合同不存在', { field: 'contractId' });
          }
          const amounts = resolveOrThrow({
            amountExclTax: cmd.amountExclTax,
            taxRate: cmd.taxRate,
            taxAmount: cmd.taxAmount,
            totalAmount: cmd.totalAmount,
          });
          const fields = repo.invoiceFieldsSet({
            direction: cmd.direction,
            invoiceNo: cmd.invoiceNo,
            title: cmd.title,
            contractId: cmd.contractId,
            amountExclTax: amounts.amountExclTax,
            taxRate: amounts.taxRate,
            taxAmount: amounts.taxAmount,
            totalAmount: amounts.totalAmount,
            issueDate: cmd.issueDate,
            remark: cmd.remark,
          });
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('finance_invoices', cmd.invoiceId, locked.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '同方向发票号已存在', { field: 'invoiceNo' });
            if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联数据不存在', { field: 'contractId' });
            throw err;
          }
          await tx.audit({
            action: 'finance.invoice.update',
            entity: INVOICE_ENTITY,
            entityId: cmd.invoiceId,
            entityVersion: newVersion,
            summary: '编辑发票',
            detail: { invoiceNo: cmd.invoiceNo, totalAmount: amounts.totalAmount },
          });
          await tx.outbox({
            eventType: 'finance.invoice.updated',
            entity: INVOICE_ENTITY,
            entityId: cmd.invoiceId,
            entityVersion: newVersion,
            payload: { status: locked.status, totalAmount: amounts.totalAmount },
          });
          return { id: cmd.invoiceId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async changeStatus(principal: RequestPrincipal, id: string, body: InvoiceStatusBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), invoiceId: id, action: body.action, expectedVersion: body.expectedVersion, comment: body.comment },
      {
        name: FINANCE_COMMANDS.INVOICE_STATUS,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.InvoiceRow>('finance_invoices', cmd.invoiceId);
          if (!locked) throw invoiceNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          const rule = STATUS_TRANSITIONS[cmd.action];
          if (!rule.from.includes(locked.status as InvoiceStatus)) {
            throw invalidTransition(`当前状态（${locked.status}）不可执行「${rule.label}」`);
          }
          const fields =
            cmd.action === 'verify'
              ? repo.invoiceStatusFieldsSet(rule.to, { verifiedBy: principal.userId, setVerifiedAt: true })
              : cmd.action === 'reopen'
                ? repo.invoiceStatusFieldsSet(rule.to, { clearVerified: true })
                : repo.invoiceStatusFieldsSet(rule.to);
          const newVersion = await tx.updateWithVersion('finance_invoices', cmd.invoiceId, locked.version, fields.setSql, fields.params);
          await tx.audit({
            action: 'finance.invoice.status',
            entity: INVOICE_ENTITY,
            entityId: cmd.invoiceId,
            entityVersion: newVersion,
            summary: rule.label,
            detail: { fromStatus: locked.status, toStatus: rule.to, comment: cmd.comment },
          });
          await tx.outbox({
            eventType: 'finance.invoice.status_changed',
            entity: INVOICE_ENTITY,
            entityId: cmd.invoiceId,
            entityVersion: newVersion,
            payload: { fromStatus: locked.status, toStatus: rule.to, action: cmd.action },
          });
          return { id: cmd.invoiceId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
