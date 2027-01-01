/**
 * RBAC：以权限点（permission key）为中心（蓝图 §2.4）。
 * - 权限点目录 / 角色目录 / 角色→权限点种子映射在此集中声明；
 * - 迁移 0002 通过 server/db/seed-data.ts 写入数据库，集成测试断言 DB 种子与此目录一致；
 * - 运行时由 auth service 从 auth_sessions → users → user_roles → role_permissions → permissions 实时读取（不缓存整文档）。
 */
import { AppError, forbidden, unauthorized } from './errors.js';

export type PermissionKey = string;

export interface Principal {
  userId: string;
  role: string;
  roles?: readonly string[];
  permissions: readonly PermissionKey[];
}

export const ANONYMOUS: Principal = { userId: '', role: 'anonymous', permissions: [] };

/** 公开路由（无需登录）在路由 config.permission 中声明的哨兵值。 */
export const PUBLIC_PERMISSION = 'public';

export const PERMISSIONS = {
  AUTH_PROFILE_READ: 'auth:profile:read',
  AUTH_CHANGE_PASSWORD: 'auth:change-password',
  AUTH_LOGOUT: 'auth:logout',
  AUTH_SESSIONS_READ: 'auth:sessions:read',
  AUTH_SESSIONS_REVOKE: 'auth:sessions:revoke',
  AUTH_SESSIONS_ROTATE: 'auth:sessions:rotate',
  AUTH_SESSIONS_REVOKE_ANY: 'auth:sessions:revoke-any',
  USERS_READ: 'users:read',
  USERS_WRITE: 'users:write',
  ROLES_READ: 'roles:read',
  ROLES_WRITE: 'roles:write',
  AUDIT_READ: 'audit:read',
  EVENTS_READ: 'events:read',
  EQUIPMENT_READ: 'equipment:read',
  EQUIPMENT_WRITE: 'equipment:write',
  WORKORDER_READ: 'workorder:read',
  WORKORDER_WRITE: 'workorder:write',
  WORKORDER_DISPATCH: 'workorder:dispatch',
  APPROVAL_READ: 'approval:read',
  APPROVAL_CREATE: 'approval:create',
  APPROVAL_DECIDE: 'approval:decide',
  APPROVAL_ARCHIVE: 'approval:archive',
  MASTER_READ: 'master:read',
  MASTER_WRITE: 'master:write',
  NOTICE_READ: 'notice:read',
  NOTICE_WRITE: 'notice:write',
  ATTACHMENT_READ: 'attachment:read',
  ATTACHMENT_WRITE: 'attachment:write',
  INSPECTION_READ: 'inspection:read',
  INSPECTION_WRITE: 'inspection:write',
  INSPECTION_VERIFY: 'inspection:verify',
  LIFECYCLE_READ: 'lifecycle:read',
  LIFECYCLE_WRITE: 'lifecycle:write',
  PROJECT_READ: 'project:read',
  PROJECT_WRITE: 'project:write',
  TENDER_READ: 'tender:read',
  TENDER_WRITE: 'tender:write',
  NEGOTIATION_READ: 'negotiation:read',
  NEGOTIATION_CREATE: 'negotiation:create',
  NEGOTIATION_QUOTE: 'negotiation:quote',
  NEGOTIATION_HOST: 'negotiation:host',
  NEGOTIATION_SIGNOFF: 'negotiation:signoff',
  NEGOTIATION_ARCHIVE: 'negotiation:archive',
  PORTAL_READ: 'portal:read',
  PORTAL_WRITE: 'portal:write',
  PORTAL_SUPPLIER: 'portal:supplier',
  FINANCE_READ: 'finance:read',
  FINANCE_WRITE: 'finance:write',
  INCENTIVE_READ: 'incentive:read',
  INCENTIVE_WRITE: 'incentive:write',
  INCENTIVE_REDEEM: 'incentive:redeem',
  INCENTIVE_MANAGE: 'incentive:manage',
  NON_MEDICAL_EQUIPMENT_READ: 'non_medical_equipment:read',
  NON_MEDICAL_EQUIPMENT_WRITE: 'non_medical_equipment:write',
  TERMINAL_READ: 'terminal:read',
  TERMINAL_WRITE: 'terminal:write',
  FIXED_ASSET_READ: 'fixed_asset:read',
  FIXED_ASSET_WRITE: 'fixed_asset:write',
} as const;

export type KnownPermission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ROLE_CODES = {
  ADMIN: 'admin',
  AUDITOR: 'auditor',
  ENGINEER: 'engineer',
  VIEWER: 'viewer',
} as const;

export type RoleCode = (typeof ROLE_CODES)[keyof typeof ROLE_CODES];

export interface PermissionDefinition {
  readonly key: KnownPermission;
  readonly module: string;
  readonly description: string;
}

export interface RoleDefinition {
  readonly code: RoleCode;
  readonly name: string;
  readonly description: string;
}

/** 权限点目录（全局唯一；新增权限点必须登记在此并写入迁移种子）。 */
export const PERMISSION_CATALOG: readonly PermissionDefinition[] = [
  { key: PERMISSIONS.AUTH_PROFILE_READ, module: 'auth', description: '读取当前登录用户信息' },
  { key: PERMISSIONS.AUTH_CHANGE_PASSWORD, module: 'auth', description: '修改本人密码' },
  { key: PERMISSIONS.AUTH_LOGOUT, module: 'auth', description: '登出当前会话' },
  { key: PERMISSIONS.AUTH_SESSIONS_READ, module: 'auth', description: '查看本人会话列表' },
  { key: PERMISSIONS.AUTH_SESSIONS_REVOKE, module: 'auth', description: '撤销本人会话' },
  { key: PERMISSIONS.AUTH_SESSIONS_ROTATE, module: 'auth', description: '轮换本人会话 token' },
  { key: PERMISSIONS.AUTH_SESSIONS_REVOKE_ANY, module: 'auth', description: '撤销任意用户会话' },
  { key: PERMISSIONS.USERS_READ, module: 'rbac', description: '查看用户列表' },
  { key: PERMISSIONS.USERS_WRITE, module: 'rbac', description: '管理用户角色' },
  { key: PERMISSIONS.ROLES_READ, module: 'rbac', description: '查看角色与权限点' },
  { key: PERMISSIONS.ROLES_WRITE, module: 'rbac', description: '管理角色权限点' },
  { key: PERMISSIONS.AUDIT_READ, module: 'audit', description: '查看审计日志' },
  { key: PERMISSIONS.EVENTS_READ, module: 'events', description: '订阅 SSE 事件流' },
  { key: PERMISSIONS.EQUIPMENT_READ, module: 'equipment', description: '查看设备台账' },
  { key: PERMISSIONS.EQUIPMENT_WRITE, module: 'equipment', description: '维护设备台账' },
  { key: PERMISSIONS.WORKORDER_READ, module: 'workorder', description: '查看工单' },
  { key: PERMISSIONS.WORKORDER_WRITE, module: 'workorder', description: '创建/处理工单' },
  { key: PERMISSIONS.WORKORDER_DISPATCH, module: 'workorder', description: '派工' },
  { key: PERMISSIONS.APPROVAL_READ, module: 'approval', description: '查看审批列表与详情（敏感字段按权限脱敏）' },
  { key: PERMISSIONS.APPROVAL_CREATE, module: 'approval', description: '发起/保存审批申请并提交草稿' },
  { key: PERMISSIONS.APPROVAL_DECIDE, module: 'approval', description: '审批同意/驳回（按节点角色校验）' },
  { key: PERMISSIONS.APPROVAL_ARCHIVE, module: 'approval', description: '归档已通过/已驳回的审批' },
  { key: PERMISSIONS.MASTER_READ, module: 'master', description: '查看基础档案（科室/人员/供应商/字典/资产分类）' },
  { key: PERMISSIONS.MASTER_WRITE, module: 'master', description: '维护基础档案（新增/编辑/停用）' },
  { key: PERMISSIONS.NOTICE_READ, module: 'notice', description: '查看通知公告并标记已读' },
  { key: PERMISSIONS.NOTICE_WRITE, module: 'notice', description: '创建/编辑/发布/归档通知公告' },
  { key: PERMISSIONS.ATTACHMENT_READ, module: 'attachment', description: '查看/下载附件元数据与文件' },
  { key: PERMISSIONS.ATTACHMENT_WRITE, module: 'attachment', description: '上传/预签名/删除附件' },
  { key: PERMISSIONS.INSPECTION_READ, module: 'inspection', description: '查看巡检计划/任务/记录与风险待办' },
  { key: PERMISSIONS.INSPECTION_WRITE, module: 'inspection', description: '维护巡检计划、创建/执行/取消巡检任务、登记与处理风险待办' },
  { key: PERMISSIONS.INSPECTION_VERIFY, module: 'inspection', description: '验证并关闭风险待办（整改闭环确认）' },
  { key: PERMISSIONS.LIFECYCLE_READ, module: 'lifecycle', description: '查看设备全生命周期台账（维保/强检/计量/报废/调配/备件）' },
  { key: PERMISSIONS.LIFECYCLE_WRITE, module: 'lifecycle', description: '维护设备全生命周期业务记录（维保/强检/计量/报废/调配/备件出入库）' },
  { key: PERMISSIONS.PROJECT_READ, module: 'project', description: '查看项目台账、重点项目监控与里程碑/周报' },
  { key: PERMISSIONS.PROJECT_WRITE, module: 'project', description: '维护项目台账、项目状态、里程碑与周报' },
  { key: PERMISSIONS.TENDER_READ, module: 'tender', description: '查看招标项目与投标人登记' },
  { key: PERMISSIONS.TENDER_WRITE, module: 'tender', description: '维护招标项目、投标人登记与招标流程动作' },
  { key: PERMISSIONS.NEGOTIATION_READ, module: 'negotiation', description: '查看阳光议价列表/详情/报价与日志（供应商按身份隔离）' },
  { key: PERMISSIONS.NEGOTIATION_CREATE, module: 'negotiation', description: '创建阳光议价会话' },
  { key: PERMISSIONS.NEGOTIATION_QUOTE, module: 'negotiation', description: '提交供应商正式报价' },
  { key: PERMISSIONS.NEGOTIATION_HOST, module: 'negotiation', description: '主持议价房间（准入/静音/暂停/开关轮次/退回报价/结束）' },
  { key: PERMISSIONS.NEGOTIATION_SIGNOFF, module: 'negotiation', description: '议价结果会签' },
  { key: PERMISSIONS.NEGOTIATION_ARCHIVE, module: 'negotiation', description: '归档议价会话（归档后只读）' },
  { key: PERMISSIONS.PORTAL_READ, module: 'portal', description: '查看门户内容、供应商协同档案与公开门户管理数据' },
  { key: PERMISSIONS.PORTAL_WRITE, module: 'portal', description: '维护公开门户内容/公告/联系渠道并发布门户公告' },
  { key: PERMISSIONS.PORTAL_SUPPLIER, module: 'portal', description: '供应商协同门户身份（需绑定 portal_supplier_accounts 后按供应商隔离访问）' },
  { key: PERMISSIONS.FINANCE_READ, module: 'finance', description: '查看合同、发票、预算、固定资产与折旧台账' },
  { key: PERMISSIONS.FINANCE_WRITE, module: 'finance', description: '维护合同与变更、发票、预算编制/执行、固定资产卡片与折旧计提' },
  { key: PERMISSIONS.INCENTIVE_READ, module: 'incentive', description: '查看报修积分账户、流水、榜单与兑换商品/兑换单' },
  { key: PERMISSIONS.INCENTIVE_WRITE, module: 'incentive', description: '维护积分规则、积分调整与兑换商品' },
  { key: PERMISSIONS.INCENTIVE_REDEEM, module: 'incentive', description: '提交积分兑换申请与撤销本人待审兑换' },
  { key: PERMISSIONS.INCENTIVE_MANAGE, module: 'incentive', description: '审核/发放/核销积分兑换申请' },
  { key: PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ, module: 'non_medical_equipment', description: '查看非医疗设备台账（含履历/变更/盘点/批次）' },
  { key: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE, module: 'non_medical_equipment', description: '维护非医疗设备台账（含履历/变更/盘点/批次）' },
  { key: PERMISSIONS.TERMINAL_READ, module: 'terminal', description: '查看终端设备台账（含履历/变更/盘点/批次）' },
  { key: PERMISSIONS.TERMINAL_WRITE, module: 'terminal', description: '维护终端设备台账（含履历/变更/盘点/批次）' },
  { key: PERMISSIONS.FIXED_ASSET_READ, module: 'fixed_asset', description: '查看固定资产台账扩展（履历/变更/盘点/导入/对账）' },
  { key: PERMISSIONS.FIXED_ASSET_WRITE, module: 'fixed_asset', description: '维护固定资产台账扩展（履历/变更/盘点/导入/对账）' },
];

export const ROLE_CATALOG: readonly RoleDefinition[] = [
  { code: ROLE_CODES.ADMIN, name: '系统管理员', description: '拥有全部权限，可管理角色权限与用户角色' },
  { code: ROLE_CODES.AUDITOR, name: '审计员', description: '只读查看用户/角色/审计日志与业务数据' },
  { code: ROLE_CODES.ENGINEER, name: '工程师', description: '设备台账维护与工单处理/派工' },
  { code: ROLE_CODES.VIEWER, name: '只读用户', description: '只读查看业务数据' },
];

/** 角色 → 权限点种子映射（入库；与迁移种子一致由集成测试断言）。 */
export const ROLE_PERMISSION_SEED: Readonly<Record<RoleCode, readonly KnownPermission[]>> = {
  admin: PERMISSION_CATALOG.map((p) => p.key),
  auditor: [
    PERMISSIONS.AUTH_PROFILE_READ,
    PERMISSIONS.AUTH_CHANGE_PASSWORD,
    PERMISSIONS.AUTH_LOGOUT,
    PERMISSIONS.AUTH_SESSIONS_READ,
    PERMISSIONS.AUTH_SESSIONS_REVOKE,
    PERMISSIONS.AUTH_SESSIONS_ROTATE,
    PERMISSIONS.USERS_READ,
    PERMISSIONS.ROLES_READ,
    PERMISSIONS.AUDIT_READ,
    PERMISSIONS.EVENTS_READ,
    PERMISSIONS.EQUIPMENT_READ,
    PERMISSIONS.WORKORDER_READ,
    PERMISSIONS.APPROVAL_READ,
    PERMISSIONS.MASTER_READ,
    PERMISSIONS.NOTICE_READ,
    PERMISSIONS.ATTACHMENT_READ,
    PERMISSIONS.INSPECTION_READ,
    PERMISSIONS.LIFECYCLE_READ,
    PERMISSIONS.PROJECT_READ,
    PERMISSIONS.TENDER_READ,
    PERMISSIONS.NEGOTIATION_READ,
    PERMISSIONS.PORTAL_READ,
    PERMISSIONS.FINANCE_READ,
    PERMISSIONS.INCENTIVE_READ,
    PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ,
    PERMISSIONS.TERMINAL_READ,
    PERMISSIONS.FIXED_ASSET_READ,
  ],
  engineer: [
    PERMISSIONS.AUTH_PROFILE_READ,
    PERMISSIONS.AUTH_CHANGE_PASSWORD,
    PERMISSIONS.AUTH_LOGOUT,
    PERMISSIONS.AUTH_SESSIONS_READ,
    PERMISSIONS.AUTH_SESSIONS_REVOKE,
    PERMISSIONS.AUTH_SESSIONS_ROTATE,
    PERMISSIONS.EVENTS_READ,
    PERMISSIONS.EQUIPMENT_READ,
    PERMISSIONS.EQUIPMENT_WRITE,
    PERMISSIONS.WORKORDER_READ,
    PERMISSIONS.WORKORDER_WRITE,
    PERMISSIONS.WORKORDER_DISPATCH,
    PERMISSIONS.APPROVAL_READ,
    PERMISSIONS.APPROVAL_CREATE,
    PERMISSIONS.APPROVAL_DECIDE,
    PERMISSIONS.MASTER_READ,
    PERMISSIONS.NOTICE_READ,
    PERMISSIONS.ATTACHMENT_READ,
    PERMISSIONS.ATTACHMENT_WRITE,
    PERMISSIONS.INSPECTION_READ,
    PERMISSIONS.INSPECTION_WRITE,
    PERMISSIONS.LIFECYCLE_READ,
    PERMISSIONS.LIFECYCLE_WRITE,
    PERMISSIONS.PROJECT_READ,
    PERMISSIONS.PROJECT_WRITE,
    PERMISSIONS.TENDER_READ,
    PERMISSIONS.TENDER_WRITE,
    PERMISSIONS.NEGOTIATION_READ,
    PERMISSIONS.NEGOTIATION_CREATE,
    PERMISSIONS.NEGOTIATION_QUOTE,
    PERMISSIONS.NEGOTIATION_HOST,
    PERMISSIONS.NEGOTIATION_SIGNOFF,
    PERMISSIONS.PORTAL_READ,
    PERMISSIONS.PORTAL_SUPPLIER,
    PERMISSIONS.FINANCE_READ,
    PERMISSIONS.FINANCE_WRITE,
    PERMISSIONS.INCENTIVE_READ,
    PERMISSIONS.INCENTIVE_WRITE,
    PERMISSIONS.INCENTIVE_REDEEM,
    PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ,
    PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE,
    PERMISSIONS.TERMINAL_READ,
    PERMISSIONS.TERMINAL_WRITE,
    PERMISSIONS.FIXED_ASSET_READ,
    PERMISSIONS.FIXED_ASSET_WRITE,
  ],
  viewer: [
    PERMISSIONS.AUTH_PROFILE_READ,
    PERMISSIONS.AUTH_CHANGE_PASSWORD,
    PERMISSIONS.AUTH_LOGOUT,
    PERMISSIONS.AUTH_SESSIONS_READ,
    PERMISSIONS.AUTH_SESSIONS_REVOKE,
    PERMISSIONS.AUTH_SESSIONS_ROTATE,
    PERMISSIONS.EVENTS_READ,
    PERMISSIONS.EQUIPMENT_READ,
    PERMISSIONS.WORKORDER_READ,
    PERMISSIONS.APPROVAL_READ,
    PERMISSIONS.MASTER_READ,
    PERMISSIONS.NOTICE_READ,
    PERMISSIONS.ATTACHMENT_READ,
    PERMISSIONS.INSPECTION_READ,
    PERMISSIONS.LIFECYCLE_READ,
    PERMISSIONS.PROJECT_READ,
    PERMISSIONS.TENDER_READ,
    PERMISSIONS.NEGOTIATION_READ,
    PERMISSIONS.PORTAL_READ,
    PERMISSIONS.FINANCE_READ,
    PERMISSIONS.INCENTIVE_READ,
    PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ,
    PERMISSIONS.TERMINAL_READ,
    PERMISSIONS.FIXED_ASSET_READ,
  ],
};

export function permissionsForRoles(roles: readonly string[]): string[] {
  const out = new Set<string>();
  for (const r of roles) {
    const keys = (ROLE_PERMISSION_SEED as Record<string, readonly string[] | undefined>)[r];
    if (keys) for (const k of keys) out.add(k);
  }
  return [...out];
}

export function hasPermission(principal: Principal, permission: PermissionKey): boolean {
  if (!principal.userId) return false;
  return principal.permissions.includes(permission);
}

/** 断言已登录且有权限；匿名抛 401，缺权限抛 403。 */
export function requirePermission(principal: Principal, permission: PermissionKey): void {
  if (!principal.userId) throw unauthorized();
  if (!hasPermission(principal, permission)) {
    throw forbidden('无权限执行此操作', { requiredPermission: permission });
  }
}

/** 权限检查：通过返回 true，否则抛 403（匿名抛 401）。 */
export function assertPermission(principal: Principal, permission: PermissionKey): boolean {
  requirePermission(principal, permission);
  return true;
}

/** 仅用于纯判断场景（不抛错）。 */
export function can(principal: Principal, permission: PermissionKey): boolean {
  return hasPermission(principal, permission);
}

export { AppError };
