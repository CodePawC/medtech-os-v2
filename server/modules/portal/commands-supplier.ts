/**
 * portal 供应商协同写命令（一）：供应商档案、账号绑定、资质、订单（含状态流转）。
 * 合同/发票/留言/反馈在 commands-supplier-part2.ts；两者在 service 层由 PortalSupplierCommandsFacade 聚合。
 * 全部经 runCommand：事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox 同事务。
 */
import { runCommand } from '../../kernel/command.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { PORTAL_COMMANDS, PORTAL_ENTITIES, PORTAL_ID_PREFIX } from './constants.js';
import * as repo from './repository-writes.js';
import * as readRepo from './repository.js';
import * as supplierRepo from './repository-supplier.js';
import type { CommandResultRef, RequestCtx } from './types.js';
import type {
  BindAccountBody,
  CreateOrderBody,
  CreateQualificationBody,
  CreateSupplierBody,
  OrderTransitionBody,
} from './schema-supplier.js';
import type { SupplierQualificationCreate } from './schema-supplier.js';
import {
  PortalCommandBase,
  baseCtx,
  invalidTransition,
  mapWriteError,
  newPortalId,
  portalDuplicate,
  portalNotFound,
  validationError,
  versionConflict,
} from './command-helpers.js';

const ORDER_FLOW: Record<string, { from: readonly string[]; to: string }> = {
  confirm: { from: ['pending'], to: 'confirmed' },
  ship: { from: ['confirmed'], to: 'shipped' },
  deliver: { from: ['shipped'], to: 'delivered' },
  cancel: { from: ['pending', 'confirmed'], to: 'cancelled' },
};

export class PortalSupplierCommandsPart1 extends PortalCommandBase {
  // ---------- 供应商档案 / 账号绑定 ----------
  async createSupplier(principal: RequestPrincipal, body: CreateSupplierBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), supplierCode: body.supplierCode, displayName: body.displayName, contactName: body.contactName, contactPhone: body.contactPhone, contactEmail: body.contactEmail, businessScope: body.businessScope, serviceRegion: body.serviceRegion },
      {
        name: PORTAL_COMMANDS.SUPPLIER_CREATE,
        async execute(tx, cmd) {
          const supplier = await supplierRepo.findSupplierByCode(tx.client, cmd.supplierCode);
          if (!supplier) throw validationError('供应商编码不存在于主数据', { field: 'supplierCode' });
          if (!supplier.is_active) throw validationError('供应商已停用，无法建立协同档案', { field: 'supplierCode' });
          const existing = await supplierRepo.findSupplierProfileBySupplierId(tx.client, supplier.id);
          if (existing) throw portalDuplicate('该供应商已建立协同档案', { supplierId: supplier.id });
          const id = newPortalId(PORTAL_ID_PREFIX.SUPPLIER_PROFILE);
          try {
            await repo.insertSupplierProfile(tx.client, {
              id,
              supplierId: supplier.id,
              displayName: cmd.displayName,
              contactName: cmd.contactName,
              contactPhone: cmd.contactPhone,
              contactEmail: cmd.contactEmail,
              businessScope: cmd.businessScope,
              serviceRegion: cmd.serviceRegion,
              createdBy: principal.userId,
            });
          } catch (err) {
            mapWriteError(err, '该供应商已建立协同档案');
          }
          await tx.audit({
            action: 'portal.suppliers.create',
            entity: PORTAL_ENTITIES.SUPPLIER_PROFILE,
            entityId: id,
            entityVersion: 1,
            summary: '新建供应商协同档案',
            detail: { supplierId: supplier.id, supplierCode: supplier.code, displayName: cmd.displayName },
          });
          await tx.outbox({
            eventType: 'portal.supplier.created',
            entity: PORTAL_ENTITIES.SUPPLIER_PROFILE,
            entityId: id,
            entityVersion: 1,
            payload: { supplierId: supplier.id, status: 'active' },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async bindAccount(principal: RequestPrincipal, profileId: string, body: BindAccountBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), profileId, username: body.username, title: body.title },
      {
        name: PORTAL_COMMANDS.SUPPLIER_BIND_ACCOUNT,
        async execute(tx, cmd) {
          const profile = await tx.lockById<readRepo.SupplierProfileRow>('portal_supplier_profiles', cmd.profileId);
          if (!profile) throw portalNotFound('供应商协同档案不存在');
          const user = await supplierRepo.findUserByUsername(tx.client, cmd.username);
          if (!user) throw validationError('待绑定账号不存在', { field: 'username' });
          const existing = await supplierRepo.findSupplierAccountByUserId(tx.client, user.id);
          if (existing) throw portalDuplicate('该账号已绑定供应商身份', { userId: user.id });
          const id = newPortalId(PORTAL_ID_PREFIX.SUPPLIER_ACCOUNT);
          try {
            await repo.insertSupplierAccount(tx.client, { id, supplierId: profile.supplier_id, userId: user.id, title: cmd.title, createdBy: principal.userId });
          } catch (err) {
            mapWriteError(err, '该账号已绑定供应商身份');
          }
          await tx.audit({
            action: 'portal.suppliers.bind-account',
            entity: PORTAL_ENTITIES.SUPPLIER_ACCOUNT,
            entityId: id,
            entityVersion: 1,
            summary: '绑定供应商协同账号',
            detail: { supplierId: profile.supplier_id, userId: user.id, username: user.username },
          });
          await tx.outbox({
            eventType: 'portal.supplier.account-bound',
            entity: PORTAL_ENTITIES.SUPPLIER_ACCOUNT,
            entityId: id,
            entityVersion: 1,
            payload: { supplierId: profile.supplier_id, userId: user.id },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  // ---------- 资质 ----------
  async createQualification(principal: RequestPrincipal, supplierId: string, body: CreateQualificationBody | SupplierQualificationCreate, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), supplierId, certType: body.certType, certNo: body.certNo, issuedOn: body.issuedOn, expiresAt: body.expiresAt, remark: body.remark },
      {
        name: PORTAL_COMMANDS.QUALIFICATION_CREATE,
        async execute(tx, cmd) {
          const profile = await supplierRepo.findSupplierProfileBySupplierId(tx.client, cmd.supplierId);
          if (!profile) throw portalNotFound('供应商协同档案不存在');
          const id = newPortalId(PORTAL_ID_PREFIX.QUALIFICATION);
          try {
            await repo.insertQualification(tx.client, {
              id,
              supplierId: cmd.supplierId,
              certType: cmd.certType,
              certNo: cmd.certNo,
              issuedOn: cmd.issuedOn,
              expiresAt: cmd.expiresAt,
              remark: cmd.remark,
              createdBy: principal.userId,
            });
          } catch (err) {
            mapWriteError(err, '资质数据不满足约束条件');
          }
          await tx.audit({
            action: 'portal.qualifications.create',
            entity: PORTAL_ENTITIES.QUALIFICATION,
            entityId: id,
            entityVersion: 1,
            summary: '登记供应商资质',
            detail: { supplierId: cmd.supplierId, certType: cmd.certType, expiresAt: cmd.expiresAt },
          });
          await tx.outbox({
            eventType: 'portal.qualification.created',
            entity: PORTAL_ENTITIES.QUALIFICATION,
            entityId: id,
            entityVersion: 1,
            payload: { supplierId: cmd.supplierId, certType: cmd.certType, expiresAt: cmd.expiresAt },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  // ---------- 订单 ----------
  async createOrder(principal: RequestPrincipal, body: CreateOrderBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), supplierId: body.supplierId, orderNo: body.orderNo, title: body.title, amount: body.amount, expectedDeliveryAt: body.expectedDeliveryAt, note: body.note },
      {
        name: PORTAL_COMMANDS.ORDER_CREATE,
        async execute(tx, cmd) {
          const profile = await supplierRepo.findSupplierProfileBySupplierId(tx.client, cmd.supplierId);
          if (!profile) throw portalNotFound('供应商协同档案不存在');
          const id = newPortalId(PORTAL_ID_PREFIX.ORDER);
          try {
            await repo.insertOrder(tx.client, {
              id,
              supplierId: cmd.supplierId,
              orderNo: cmd.orderNo,
              title: cmd.title,
              amount: cmd.amount,
              expectedDeliveryAt: cmd.expectedDeliveryAt,
              note: cmd.note,
              createdBy: principal.userId,
            });
          } catch (err) {
            mapWriteError(err, '订单号已存在');
          }
          await tx.audit({
            action: 'portal.orders.create',
            entity: PORTAL_ENTITIES.ORDER,
            entityId: id,
            entityVersion: 1,
            summary: '新建供应商协同订单',
            detail: { supplierId: cmd.supplierId, orderNo: cmd.orderNo, amount: cmd.amount },
          });
          await tx.outbox({
            eventType: 'portal.order.created',
            entity: PORTAL_ENTITIES.ORDER,
            entityId: id,
            entityVersion: 1,
            payload: { supplierId: cmd.supplierId, orderNo: cmd.orderNo, status: 'pending' },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async transitionOrder(principal: RequestPrincipal, id: string, body: OrderTransitionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), orderId: id, action: body.action, expectedVersion: body.expectedVersion },
      {
        name: PORTAL_COMMANDS.ORDER_TRANSITION,
        async execute(tx, cmd) {
          const locked = await tx.lockById<readRepo.OrderRow>('portal_orders', cmd.orderId);
          if (!locked) throw portalNotFound('订单不存在');
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          const flow = ORDER_FLOW[cmd.action];
          if (!flow || !flow.from.includes(locked.status)) throw invalidTransition('订单当前状态不允许该操作');
          const fields = repo.statusFieldsSet(flow.to);
          const newVersion = await tx.updateWithVersion('portal_orders', cmd.orderId, locked.version, fields.setSql, fields.params);
          await tx.audit({
            action: `portal.orders.${cmd.action}`,
            entity: PORTAL_ENTITIES.ORDER,
            entityId: cmd.orderId,
            entityVersion: newVersion,
            summary: '订单状态流转',
            detail: { supplierId: locked.supplier_id, fromStatus: locked.status, toStatus: flow.to },
          });
          await tx.outbox({
            eventType: 'portal.order.transitioned',
            entity: PORTAL_ENTITIES.ORDER,
            entityId: cmd.orderId,
            entityVersion: newVersion,
            payload: { supplierId: locked.supplier_id, action: cmd.action, fromStatus: locked.status, toStatus: flow.to },
          });
          return { id: cmd.orderId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

}
