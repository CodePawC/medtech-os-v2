/**
 * portal 供应商协同写命令（二）：合同/发票/留言/反馈。
 * 与 commands-supplier.ts 同属 PortalSupplierCommands 拆分实现，通过 commands-supplier.ts 聚合导出。
 */
import { runCommand } from '../../kernel/command.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { PORTAL_COMMANDS, PORTAL_ENTITIES, PORTAL_ID_PREFIX } from './constants.js';
import * as repo from './repository-writes.js';
import * as readRepo from './repository.js';
import * as supplierRepo from './repository-supplier.js';
import type { CommandResultRef, RequestCtx } from './types.js';
import type {
  CreateContractBody,
  CreateInvoiceBody,
  HandleFeedbackBody,
  InvoiceTransitionBody,
  ReplyMessageBody,
} from './schema-supplier.js';
import type {
  SupplierFeedbackCreate,
  SupplierInvoiceCreate,
  SupplierMessageCreate,
} from './schema-supplier.js';
import { PortalSupplierCommandsPart1 } from './commands-supplier.js';
import {
  PortalCommandBase,
  baseCtx,
  invalidTransition,
  mapWriteError,
  newPortalId,
  portalNotFound,
  validationError,
  versionConflict,
} from './command-helpers.js';

const INVOICE_FLOW: Record<string, { from: readonly string[]; to: string }> = {
  verify: { from: ['submitted'], to: 'verified' },
  pay: { from: ['verified'], to: 'paid' },
  reject: { from: ['submitted', 'verified'], to: 'rejected' },
};

const FEEDBACK_FLOW: Record<string, { from: readonly string[]; to: string }> = {
  process: { from: ['open'], to: 'processing' },
  resolve: { from: ['processing'], to: 'resolved' },
  close: { from: ['resolved'], to: 'closed' },
};

export class PortalSupplierCommands extends PortalSupplierCommandsPart1 {
  // ---------- 合同 ----------
  async createContract(principal: RequestPrincipal, body: CreateContractBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), supplierId: body.supplierId, contractNo: body.contractNo, title: body.title, amount: body.amount, startsOn: body.startsOn, endsOn: body.endsOn, note: body.note },
      {
        name: PORTAL_COMMANDS.CONTRACT_CREATE,
        async execute(tx, cmd) {
          const profile = await supplierRepo.findSupplierProfileBySupplierId(tx.client, cmd.supplierId);
          if (!profile) throw portalNotFound('供应商协同档案不存在');
          const id = newPortalId(PORTAL_ID_PREFIX.CONTRACT);
          try {
            await repo.insertContract(tx.client, {
              id,
              supplierId: cmd.supplierId,
              contractNo: cmd.contractNo,
              title: cmd.title,
              amount: cmd.amount,
              startsOn: cmd.startsOn,
              endsOn: cmd.endsOn,
              note: cmd.note,
              createdBy: principal.userId,
            });
          } catch (err) {
            mapWriteError(err, '合同编号已存在');
          }
          await tx.audit({
            action: 'portal.contracts.create',
            entity: PORTAL_ENTITIES.CONTRACT,
            entityId: id,
            entityVersion: 1,
            summary: '新建供应商协同合同',
            detail: { supplierId: cmd.supplierId, contractNo: cmd.contractNo, amount: cmd.amount },
          });
          await tx.outbox({
            eventType: 'portal.contract.created',
            entity: PORTAL_ENTITIES.CONTRACT,
            entityId: id,
            entityVersion: 1,
            payload: { supplierId: cmd.supplierId, contractNo: cmd.contractNo, status: 'draft' },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  // ---------- 发票 ----------
  async submitInvoice(principal: RequestPrincipal, supplierId: string, body: CreateInvoiceBody | SupplierInvoiceCreate, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), supplierId, orderId: body.orderId, invoiceNo: body.invoiceNo, amount: body.amount, issuedOn: body.issuedOn, dueOn: body.dueOn, note: body.note },
      {
        name: PORTAL_COMMANDS.INVOICE_SUBMIT,
        async execute(tx, cmd) {
          const profile = await supplierRepo.findSupplierProfileBySupplierId(tx.client, cmd.supplierId);
          if (!profile) throw portalNotFound('供应商协同档案不存在');
          if (cmd.orderId) {
            const order = await supplierRepo.findOrderById(tx.client, cmd.orderId);
            if (!order) throw validationError('关联订单不存在', { field: 'orderId' });
            if (order.supplier_id !== cmd.supplierId) throw portalNotFound('关联订单不存在');
          }
          const id = newPortalId(PORTAL_ID_PREFIX.INVOICE);
          try {
            await repo.insertInvoice(tx.client, {
              id,
              supplierId: cmd.supplierId,
              orderId: cmd.orderId,
              invoiceNo: cmd.invoiceNo,
              amount: cmd.amount,
              issuedOn: cmd.issuedOn,
              dueOn: cmd.dueOn,
              note: cmd.note,
              createdBy: principal.userId,
            });
          } catch (err) {
            mapWriteError(err, '发票号已存在');
          }
          await tx.audit({
            action: 'portal.invoices.submit',
            entity: PORTAL_ENTITIES.INVOICE,
            entityId: id,
            entityVersion: 1,
            summary: '提交供应商发票',
            detail: { supplierId: cmd.supplierId, invoiceNo: cmd.invoiceNo, amount: cmd.amount, orderId: cmd.orderId },
          });
          await tx.outbox({
            eventType: 'portal.invoice.submitted',
            entity: PORTAL_ENTITIES.INVOICE,
            entityId: id,
            entityVersion: 1,
            payload: { supplierId: cmd.supplierId, invoiceNo: cmd.invoiceNo, status: 'submitted' },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async transitionInvoice(principal: RequestPrincipal, id: string, body: InvoiceTransitionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), invoiceId: id, action: body.action, expectedVersion: body.expectedVersion },
      {
        name: PORTAL_COMMANDS.INVOICE_TRANSITION,
        async execute(tx, cmd) {
          const locked = await tx.lockById<readRepo.InvoiceRow>('portal_invoices', cmd.invoiceId);
          if (!locked) throw portalNotFound('发票不存在');
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          const flow = INVOICE_FLOW[cmd.action];
          if (!flow || !flow.from.includes(locked.status)) throw invalidTransition('发票当前状态不允许该操作');
          const fields = repo.statusFieldsSet(flow.to);
          const newVersion = await tx.updateWithVersion('portal_invoices', cmd.invoiceId, locked.version, fields.setSql, fields.params);
          await tx.audit({
            action: `portal.invoices.${cmd.action}`,
            entity: PORTAL_ENTITIES.INVOICE,
            entityId: cmd.invoiceId,
            entityVersion: newVersion,
            summary: '发票状态流转',
            detail: { supplierId: locked.supplier_id, fromStatus: locked.status, toStatus: flow.to },
          });
          await tx.outbox({
            eventType: 'portal.invoice.transitioned',
            entity: PORTAL_ENTITIES.INVOICE,
            entityId: cmd.invoiceId,
            entityVersion: newVersion,
            payload: { supplierId: locked.supplier_id, action: cmd.action, fromStatus: locked.status, toStatus: flow.to },
          });
          return { id: cmd.invoiceId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  // ---------- 留言 ----------
  async postMessage(principal: RequestPrincipal, supplierId: string, senderType: 'supplier' | 'staff', body: SupplierMessageCreate | { category: string; subject: string; body: string }, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), supplierId, senderType, category: body.category, subject: body.subject, body: body.body },
      {
        name: PORTAL_COMMANDS.MESSAGE_POST,
        async execute(tx, cmd) {
          const profile = await supplierRepo.findSupplierProfileBySupplierId(tx.client, cmd.supplierId);
          if (!profile) throw portalNotFound('供应商协同档案不存在');
          const id = newPortalId(PORTAL_ID_PREFIX.MESSAGE);
          try {
            await repo.insertMessage(tx.client, {
              id,
              supplierId: cmd.supplierId,
              parentId: null,
              category: cmd.category,
              subject: cmd.subject,
              body: cmd.body,
              senderType: cmd.senderType,
              senderUserId: principal.userId,
            });
          } catch (err) {
            mapWriteError(err, '留言数据不满足约束条件');
          }
          await tx.audit({
            action: 'portal.messages.post',
            entity: PORTAL_ENTITIES.MESSAGE,
            entityId: id,
            entityVersion: 1,
            summary: '发起协同留言',
            detail: { supplierId: cmd.supplierId, category: cmd.category, senderType: cmd.senderType },
          });
          await tx.outbox({
            eventType: 'portal.message.posted',
            entity: PORTAL_ENTITIES.MESSAGE,
            entityId: id,
            entityVersion: 1,
            payload: { supplierId: cmd.supplierId, category: cmd.category, senderType: cmd.senderType },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async replyMessage(principal: RequestPrincipal, messageId: string, senderType: 'supplier' | 'staff', body: ReplyMessageBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), messageId, senderType, body: body.body },
      {
        name: PORTAL_COMMANDS.MESSAGE_REPLY,
        async execute(tx, cmd) {
          const locked = await tx.lockById<readRepo.MessageRow>('portal_messages', cmd.messageId);
          if (!locked) throw portalNotFound('留言不存在');
          const rootId = locked.parent_id ?? locked.id;
          const root = rootId === locked.id ? locked : await tx.lockById<readRepo.MessageRow>('portal_messages', rootId);
          if (!root) throw portalNotFound('留言不存在');
          if (root.status === 'closed') throw invalidTransition('留言主题已关闭，不可回复');
          const replyId = newPortalId(PORTAL_ID_PREFIX.MESSAGE);
          try {
            await repo.insertMessage(tx.client, {
              id: replyId,
              supplierId: root.supplier_id,
              parentId: root.id,
              category: root.category,
              subject: '',
              body: cmd.body,
              senderType: cmd.senderType,
              senderUserId: principal.userId,
            });
          } catch (err) {
            mapWriteError(err, '回复数据不满足约束条件');
          }
          const nextStatus = cmd.senderType === 'staff' ? 'replied' : 'open';
          const fields = repo.messageStatusFieldsSet(nextStatus);
          const newVersion = await tx.updateWithVersion('portal_messages', root.id, root.version, fields.setSql, fields.params);
          await tx.audit({
            action: 'portal.messages.reply',
            entity: PORTAL_ENTITIES.MESSAGE,
            entityId: root.id,
            entityVersion: newVersion,
            summary: '回复协同留言',
            detail: { supplierId: root.supplier_id, replyId, senderType: cmd.senderType, fromStatus: root.status, toStatus: nextStatus },
          });
          await tx.outbox({
            eventType: 'portal.message.replied',
            entity: PORTAL_ENTITIES.MESSAGE,
            entityId: root.id,
            entityVersion: newVersion,
            payload: { supplierId: root.supplier_id, replyId, senderType: cmd.senderType, toStatus: nextStatus },
          });
          return { id: replyId, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  // ---------- 反馈 ----------
  async submitFeedback(principal: RequestPrincipal, supplierId: string, body: SupplierFeedbackCreate, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), supplierId, category: body.category, subject: body.subject, content: body.content },
      {
        name: PORTAL_COMMANDS.FEEDBACK_SUBMIT,
        async execute(tx, cmd) {
          const profile = await supplierRepo.findSupplierProfileBySupplierId(tx.client, cmd.supplierId);
          if (!profile) throw portalNotFound('供应商协同档案不存在');
          const id = newPortalId(PORTAL_ID_PREFIX.FEEDBACK);
          try {
            await repo.insertFeedback(tx.client, {
              id,
              supplierId: cmd.supplierId,
              category: cmd.category,
              subject: cmd.subject,
              content: cmd.content,
              submittedBy: principal.userId,
            });
          } catch (err) {
            mapWriteError(err, '反馈数据不满足约束条件');
          }
          await tx.audit({
            action: 'portal.feedback.submit',
            entity: PORTAL_ENTITIES.FEEDBACK,
            entityId: id,
            entityVersion: 1,
            summary: '提交供应商反馈',
            detail: { supplierId: cmd.supplierId, category: cmd.category },
          });
          await tx.outbox({
            eventType: 'portal.feedback.submitted',
            entity: PORTAL_ENTITIES.FEEDBACK,
            entityId: id,
            entityVersion: 1,
            payload: { supplierId: cmd.supplierId, category: cmd.category, status: 'open' },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async handleFeedback(principal: RequestPrincipal, id: string, body: HandleFeedbackBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), feedbackId: id, action: body.action, handlingNote: body.handlingNote, expectedVersion: body.expectedVersion },
      {
        name: PORTAL_COMMANDS.FEEDBACK_HANDLE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<readRepo.FeedbackRow>('portal_feedback', cmd.feedbackId);
          if (!locked) throw portalNotFound('反馈不存在');
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          const flow = FEEDBACK_FLOW[cmd.action];
          if (!flow || !flow.from.includes(locked.status)) throw invalidTransition('反馈当前状态不允许该操作');
          const note = cmd.handlingNote.trim() !== '' ? cmd.handlingNote : locked.handling_note;
          const fields = repo.feedbackHandleFieldsSet({ status: flow.to, handlingNote: note, handledBy: principal.userId });
          const newVersion = await tx.updateWithVersion('portal_feedback', cmd.feedbackId, locked.version, fields.setSql, fields.params);
          await tx.audit({
            action: `portal.feedback.${cmd.action}`,
            entity: PORTAL_ENTITIES.FEEDBACK,
            entityId: cmd.feedbackId,
            entityVersion: newVersion,
            summary: '处理供应商反馈',
            detail: { supplierId: locked.supplier_id, fromStatus: locked.status, toStatus: flow.to },
          });
          await tx.outbox({
            eventType: 'portal.feedback.handled',
            entity: PORTAL_ENTITIES.FEEDBACK,
            entityId: cmd.feedbackId,
            entityVersion: newVersion,
            payload: { supplierId: locked.supplier_id, action: cmd.action, fromStatus: locked.status, toStatus: flow.to },
          });
          return { id: cmd.feedbackId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
