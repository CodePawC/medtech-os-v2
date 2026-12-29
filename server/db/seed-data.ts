/**
 * 系统内置种子数据（蓝图 §6：新库空库启动，仅种子写入系统内置数据）。
 * 迁移 0002 引用本文件写入 roles / permissions / role_permissions / 默认管理员 / 字典 / 站点设置；
 * 角色与权限点目录与 server/shared/rbac.ts 保持单一事实来源（集成测试断言 DB 与目录一致）。
 * 注意：这里的初始口令仅用于种子占位，首次登录强制改密；生产部署后必须立即改密。
 */
import { PERMISSION_CATALOG, ROLE_CATALOG, ROLE_PERMISSION_SEED, ROLE_CODES } from '../shared/rbac.js';

export const DEFAULT_ADMIN = {
  id: 'USR-0001',
  username: 'admin',
  displayName: '系统管理员',
  /** 初始口令占位：Medtech#Init2026（scrypt N=2^15, r=8, p=1；首次登录强制改密） */
  initialPasswordHint: 'Medtech#Init2026',
  passwordHash:
    'scrypt$N=32768,r=8,p=1$qiimdYa4KdoxiKiJZM0IrQ==$kcHh0PM0uWckYy5tZ1E8qepRk1mY7F93ytAb+a6PnhfKkwJvpf4KpExKKDIVFb80/edTF771+4QNT04/jKy2Bw==',
} as const;

export const SEED_ROLES = ROLE_CATALOG;
export const SEED_PERMISSIONS = PERMISSION_CATALOG;

export function seedRolePermissions(): Array<{ roleCode: string; permissionKey: string }> {
  const out: Array<{ roleCode: string; permissionKey: string }> = [];
  for (const role of ROLE_CATALOG) {
    for (const permissionKey of ROLE_PERMISSION_SEED[role.code]) out.push({ roleCode: role.code, permissionKey });
  }
  return out;
}

/** 字典种子（设备分类；科室等基础档案可后续按 v2 规范导入）。 */
export const SEED_DICTIONARIES: ReadonlyArray<{ category: string; code: string; label: string; sortOrder: number }> = [
  { category: 'device_category', code: 'imaging', label: '影像设备', sortOrder: 1 },
  { category: 'device_category', code: 'life_support', label: '生命支持设备', sortOrder: 2 },
  { category: 'device_category', code: 'lab', label: '检验设备', sortOrder: 3 },
  { category: 'device_category', code: 'treatment', label: '治疗设备', sortOrder: 4 },
  { category: 'device_category', code: 'other', label: '其他设备', sortOrder: 99 },
];

/** 设备分类种子（S3-a equipment_categories 独立表；与 0002 dictionaries 的 device_category 字典项保持一致）。 */
export const SEED_EQUIPMENT_CATEGORIES: ReadonlyArray<{ id: string; name: string; description: string; sortOrder: number }> = [
  { id: 'imaging', name: '影像设备', description: '影像诊断类设备（DR/CT/MR 等）', sortOrder: 1 },
  { id: 'life_support', name: '生命支持设备', description: '生命支持与急救类设备', sortOrder: 2 },
  { id: 'lab', name: '检验设备', description: '检验与病理类设备', sortOrder: 3 },
  { id: 'treatment', name: '治疗设备', description: '治疗与康复类设备', sortOrder: 4 },
  { id: 'other', name: '其他设备', description: '其他医疗设备', sortOrder: 99 },
];

/** 站点设置种子。 */
export const SEED_SITE_SETTINGS: ReadonlyArray<{ key: string; value: string; description: string }> = [
  { key: 'site.name', value: 'MEDTECH OS v2', description: '站点名称' },
  { key: 'site.locale', value: 'zh-CN', description: '默认语言' },
  { key: 'site.timezone', value: 'Asia/Shanghai', description: '默认时区' },
];

export { ROLE_CODES };
