/**
 * master-data 纯函数单元测试：zod 契约（.strict() / 校验规则）与 view-model / page-model 派生数据。
 * 不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import {
  categoryFormSchema,
  createCategoryBodySchema,
  createDepartmentBodySchema,
  createDictionaryBodySchema,
  createStaffBodySchema,
  createSupplierBodySchema,
  deactivateFormSchema,
  departmentFormSchema,
  dictionaryFormSchema,
  dictionaryKeyParamSchema,
  listCategoriesQuerySchema,
  listDepartmentsQuerySchema,
  listDictionariesQuerySchema,
  listStaffQuerySchema,
  masterPageQuerySchema,
  staffFormSchema,
  supplierFormSchema,
  updateCategoryBodySchema,
  updateDepartmentBodySchema,
  updateDictionaryBodySchema,
  updateStaffBodySchema,
  updateSupplierBodySchema,
} from '../../server/modules/master-data/schema.js';
import {
  formatDateTime,
  isActiveLabel,
  toCategoryView,
  toDepartmentView,
  toDictionaryView,
  toStaffView,
  toSupplierView,
} from '../../server/modules/master-data/view-model.js';
import {
  buildPagination,
  buildTabs,
  categoryForm,
  categoryRow,
  departmentForm,
  departmentRow,
  dictionaryForm,
  dictionaryRow,
  staffForm,
  staffRow,
  supplierForm,
  supplierRow,
} from '../../server/modules/master-data/page-model.js';
import type {
  CategoryRow,
  DepartmentRow,
  DictionaryRow,
  StaffRow,
  SupplierRow,
} from '../../server/modules/master-data/repository.js';

const NOW = new Date('2026-01-02T03:04:05Z');

const DEPT_ROW: DepartmentRow = {
  id: 'DEP-ABCDEF123456',
  code: 'RAD',
  name: '影像科',
  contact_name: '张三',
  contact_phone: '13800138000',
  description: '放射影像',
  sort_order: 1,
  is_active: true,
  version: 2,
  created_at: NOW,
  updated_at: NOW,
};
const STAFF_ROW: StaffRow = {
  id: 'STF-ABCDEF123456',
  employee_no: 'E001',
  name: '李四',
  department_id: 'DEP-ABCDEF123456',
  department_name: '影像科',
  title: '技师',
  phone: '13900139000',
  email: 'a@b.cn',
  is_active: true,
  version: 1,
  created_at: NOW,
  updated_at: NOW,
};
const SUPPLIER_ROW: SupplierRow = {
  id: 'SUP-ABCDEF123456',
  code: 'S1',
  name: '某医疗设备公司',
  contact_name: '王五',
  contact_phone: '13700137000',
  email: 's@b.cn',
  address: '上海',
  is_active: true,
  version: 1,
  created_at: NOW,
  updated_at: NOW,
};
const DICT_ROW: DictionaryRow = {
  category: 'device_category',
  code: 'imaging',
  label: '影像设备',
  sort_order: 1,
  is_active: true,
  version: 1,
  created_at: NOW,
  updated_at: NOW,
};
const CAT_ROW: CategoryRow = {
  id: 'imaging',
  name: '影像设备',
  description: 'DR/CT',
  sort_order: 1,
  ledger_type: 'medical',
  is_active: true,
  version: 1,
  created_at: NOW,
  updated_at: NOW,
};

describe('master-data schema：.strict() 与字段校验', () => {
  it('创建科室：合法载荷通过并补默认值；未知字段被 .strict() 拒绝；编码/名称非法被拒绝', () => {
    const ok = createDepartmentBodySchema.parse({ code: 'RAD_01', name: ' 影像科 ' });
    expect(ok).toEqual({ code: 'RAD_01', name: '影像科', contactName: '', contactPhone: '', description: '', sortOrder: 0 });
    expect(createDepartmentBodySchema.safeParse({ code: 'RAD_01', name: '影像科', extra: 1 }).success).toBe(false);
    expect(createDepartmentBodySchema.safeParse({ code: 'x', name: '影像科' }).success).toBe(false);
    expect(createDepartmentBodySchema.safeParse({ code: 'RAD 01', name: '影像科' }).success).toBe(false);
    expect(createDepartmentBodySchema.safeParse({ code: 'RAD_01', name: '   ' }).success).toBe(false);
    expect(createDepartmentBodySchema.safeParse({ code: 'RAD_01', name: '影像科', sortOrder: 10000 }).success).toBe(false);
  });

  it('更新科室：expectedVersion 必填正整数；isActive 布尔；缺 expectedVersion 拒绝', () => {
    expect(updateDepartmentBodySchema.safeParse({ name: '影像科' }).success).toBe(false);
    expect(updateDepartmentBodySchema.safeParse({ expectedVersion: 0, name: '影像科' }).success).toBe(false);
    expect(updateDepartmentBodySchema.parse({ expectedVersion: 1, name: '影像科', isActive: false })).toMatchObject({
      expectedVersion: 1,
      isActive: false,
      sortOrder: 0,
    });
  });

  it('人员：工号格式 + 邮箱校验 + departmentId 可空/空串；未知字段拒绝', () => {
    expect(createStaffBodySchema.parse({ employeeNo: 'E001', name: '李四' })).toMatchObject({ email: '' });
    expect(createStaffBodySchema.parse({ employeeNo: 'E001', name: '李四' })).not.toHaveProperty('departmentId');
    expect(createStaffBodySchema.parse({ employeeNo: 'E001', name: '李四', departmentId: '' })).toMatchObject({ departmentId: '' });
    expect(createStaffBodySchema.parse({ employeeNo: 'E001', name: '李四', departmentId: null })).toMatchObject({ departmentId: null });
    expect(createStaffBodySchema.parse({ employeeNo: 'E001', name: '李四', departmentId: 'DEP-ABCDEF' })).toMatchObject({ departmentId: 'DEP-ABCDEF' });
    expect(createStaffBodySchema.safeParse({ employeeNo: 'E001', name: '李四', email: 'not-mail' }).success).toBe(false);
    expect(createStaffBodySchema.safeParse({ employeeNo: 'E001', name: '李四', departmentId: 'BAD' }).success).toBe(false);
    expect(createStaffBodySchema.safeParse({ employeeNo: 'E001', name: '李四', foo: 'bar' }).success).toBe(false);
    expect(updateStaffBodySchema.safeParse({ expectedVersion: 1, name: '李四', isActive: true }).success).toBe(true);
  });

  it('供应商：编码/名称/邮箱校验；更新 requires expectedVersion', () => {
    expect(createSupplierBodySchema.safeParse({ code: 'S-01', name: '某医疗设备公司' }).success).toBe(true);
    expect(createSupplierBodySchema.safeParse({ code: 'S-01', name: '某医疗设备公司', email: 'bad' }).success).toBe(false);
    expect(createSupplierBodySchema.safeParse({ code: 'S-01', name: '' }).success).toBe(false);
    expect(updateSupplierBodySchema.safeParse({ name: 'x' }).success).toBe(false);
    expect(updateSupplierBodySchema.safeParse({ expectedVersion: 1, name: '某医疗设备公司' }).success).toBe(true);
  });

  it('字典：category/code 小写格式；复合主键参数；未知字段拒绝', () => {
    expect(createDictionaryBodySchema.parse({ category: 'device_category', code: 'ct', label: 'CT' })).toMatchObject({ sortOrder: 0 });
    expect(createDictionaryBodySchema.safeParse({ category: 'Bad', code: 'ct', label: 'CT' }).success).toBe(false);
    expect(createDictionaryBodySchema.safeParse({ category: 'device_category', code: 'CT', label: 'CT' }).success).toBe(false);
    expect(createDictionaryBodySchema.safeParse({ category: 'device_category', code: 'ct', label: 'CT', x: 1 }).success).toBe(false);
    expect(dictionaryKeyParamSchema.safeParse({ category: 'device_category', code: 'imaging' }).success).toBe(true);
    expect(dictionaryKeyParamSchema.safeParse({ category: 'device_category', code: 'BAD' }).success).toBe(false);
    expect(updateDictionaryBodySchema.safeParse({ expectedVersion: 1, label: '影像设备' }).success).toBe(true);
    expect(updateDictionaryBodySchema.safeParse({ expectedVersion: 1, label: '影像设备', isActive: 'false' }).success).toBe(false);
    expect(listDictionariesQuerySchema.safeParse({ category: 'device_category' }).success).toBe(true);
    expect(listDictionariesQuerySchema.safeParse({ category: 'Bad' }).success).toBe(false);
  });

  it('资产分类：id 即 code（小写字母开头）；ledgerType 默认 medical / 合法三值 / 非法拒绝；创建/更新校验；列表按 ledgerType 筛选', () => {
    expect(createCategoryBodySchema.parse({ id: 'us_ultrasound', name: '超声' })).toMatchObject({ description: '', sortOrder: 0, ledgerType: 'medical' });
    expect(createCategoryBodySchema.parse({ id: 'nm_hvac', name: '空调通风', ledgerType: 'non_medical' })).toMatchObject({ ledgerType: 'non_medical' });
    expect(createCategoryBodySchema.parse({ id: 'term_desktop', name: '台式电脑', ledgerType: 'terminal' })).toMatchObject({ ledgerType: 'terminal' });
    expect(createCategoryBodySchema.safeParse({ id: 'x_cat', name: '非法类型', ledgerType: 'fixed_asset' }).success).toBe(false);
    expect(createCategoryBodySchema.safeParse({ id: 'Imaging', name: '影像' }).success).toBe(false);
    expect(createCategoryBodySchema.safeParse({ id: 'a', name: '影像' }).success).toBe(false);
    expect(createCategoryBodySchema.safeParse({ id: 'imaging', name: '影像', extra: true }).success).toBe(false);
    expect(updateCategoryBodySchema.safeParse({ expectedVersion: 2, name: '影像设备', isActive: false }).success).toBe(true);
    expect(updateCategoryBodySchema.parse({ expectedVersion: 2, name: '影像设备', isActive: false })).not.toHaveProperty('ledgerType');
    expect(updateCategoryBodySchema.parse({ expectedVersion: 2, name: '空调通风', ledgerType: 'non_medical' })).toMatchObject({ ledgerType: 'non_medical' });
    expect(updateCategoryBodySchema.safeParse({ expectedVersion: 2, name: '影像设备', ledgerType: 'bad' }).success).toBe(false);
    expect(updateCategoryBodySchema.safeParse({ name: '影像设备' }).success).toBe(false);
    expect(listCategoriesQuerySchema.parse({ ledgerType: 'non_medical' })).toMatchObject({ ledgerType: 'non_medical', page: 1, pageSize: 20 });
    expect(listCategoriesQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(listCategoriesQuerySchema.safeParse({ ledgerType: 'fixed_asset' }).success).toBe(false);
    expect(listCategoriesQuerySchema.safeParse({ foo: 'bar' }).success).toBe(false);
  });

  it('列表查询：page/pageSize 强制转换与范围；isActive 字符串转布尔；未知参数拒绝', () => {
    expect(listDepartmentsQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(listDepartmentsQuerySchema.parse({ page: '2', pageSize: '50', isActive: 'false', q: ' 影像 ' })).toMatchObject({
      page: 2,
      pageSize: 50,
      isActive: false,
      q: '影像',
    });
    expect(listDepartmentsQuerySchema.safeParse({ pageSize: '101' }).success).toBe(false);
    expect(listDepartmentsQuerySchema.safeParse({ page: '0' }).success).toBe(false);
    expect(listDepartmentsQuerySchema.safeParse({ isActive: 'yes' }).success).toBe(false);
    expect(listDepartmentsQuerySchema.safeParse({ foo: 'bar' }).success).toBe(false);
    expect(listStaffQuerySchema.safeParse({ departmentId: 'BAD' }).success).toBe(false);
    expect(listStaffQuerySchema.safeParse({ departmentId: 'DEP-ABCDEF' }).success).toBe(true);
  });

  it('SSR 页面查询：空串归一化 + tab 默认 departments；表单 schema 处理 checkbox 与空串 expectedVersion', () => {
    expect(masterPageQuerySchema.parse({ tab: '', q: '', page: '' })).toEqual({ tab: 'departments', page: 1, pageSize: 20 });
    expect(masterPageQuerySchema.parse({ tab: 'staff', q: '张' })).toMatchObject({ tab: 'staff', q: '张' });
    expect(masterPageQuerySchema.safeParse({ tab: 'unknown' }).success).toBe(false);
    const form = departmentFormSchema.parse({ code: 'RAD', name: '影像科', isActive: 'on', expectedVersion: '' });
    expect(form).toMatchObject({ isActive: true, expectedVersion: undefined });
    expect(staffFormSchema.safeParse({ employeeNo: 'E1', name: '李四' }).success).toBe(true);
    expect(supplierFormSchema.safeParse({ code: 'S1', name: '供应商' }).success).toBe(true);
    expect(dictionaryFormSchema.safeParse({ category: 'device_category', code: 'ct', label: 'CT' }).success).toBe(true);
    expect(categoryFormSchema.safeParse({ id: 'imaging', name: '影像' }).success).toBe(true);
    expect(categoryFormSchema.parse({ id: 'nm_hvac', name: '空调通风' })).toMatchObject({ ledgerType: 'medical' });
    expect(categoryFormSchema.parse({ id: 'nm_hvac', name: '空调通风', ledgerType: 'non_medical' })).toMatchObject({ ledgerType: 'non_medical' });
    expect(categoryFormSchema.safeParse({ id: 'nm_hvac', name: '空调通风', ledgerType: 'bad' }).success).toBe(false);
    expect(deactivateFormSchema.safeParse({ expectedVersion: '3' }).success).toBe(true);
    expect(deactivateFormSchema.safeParse({}).success).toBe(false);
  });
});

describe('master-data view-model：行 → 视图（Asia/Shanghai 时间、启用文案）', () => {
  it('formatDateTime 固定 +08:00；空值返回空串', () => {
    expect(formatDateTime(NOW)).toBe('2026-01-02 11:04');
    expect(formatDateTime('2026-01-02T03:04:05Z')).toBe('2026-01-02 11:04');
    expect(formatDateTime(null)).toBe('');
    expect(formatDateTime('not-a-date')).toBe('');
  });

  it('isActiveLabel：启用/已停用', () => {
    expect(isActiveLabel(true)).toBe('启用');
    expect(isActiveLabel(false)).toBe('已停用');
  });

  it('五类视图映射字段与 camelCase 输出', () => {
    expect(toDepartmentView(DEPT_ROW)).toMatchObject({
      id: 'DEP-ABCDEF123456',
      code: 'RAD',
      name: '影像科',
      contactName: '张三',
      version: 2,
      isActive: true,
      createdAt: '2026-01-02 11:04',
    });
    expect(toStaffView(STAFF_ROW)).toMatchObject({
      id: 'STF-ABCDEF123456',
      employeeNo: 'E001',
      departmentId: 'DEP-ABCDEF123456',
      departmentName: '影像科',
    });
    expect(toStaffView({ ...STAFF_ROW, department_id: null, department_name: undefined })).toMatchObject({ departmentId: null, departmentName: null });
    expect(toSupplierView(SUPPLIER_ROW)).toMatchObject({ id: 'SUP-ABCDEF123456', code: 'S1', address: '上海' });
    expect(toDictionaryView(DICT_ROW)).toMatchObject({ category: 'device_category', code: 'imaging', label: '影像设备' });
    expect(toCategoryView(CAT_ROW)).toMatchObject({ id: 'imaging', name: '影像设备', description: 'DR/CT', ledgerType: 'medical' });
    expect(toCategoryView({ ...CAT_ROW, id: 'term_pda', name: 'PDA/手持终端', ledger_type: 'terminal' })).toMatchObject({ ledgerType: 'terminal' });
  });
});

describe('master-data page-model：分区页 VM 纯函数', () => {
  it('buildTabs：5 个分区，当前分区 active 且 href 带 tab', () => {
    const tabs = buildTabs('suppliers');
    expect(tabs.map((t) => t.key)).toEqual(['departments', 'staff', 'suppliers', 'dictionaries', 'categories']);
    expect(tabs.filter((t) => t.active).map((t) => t.key)).toEqual(['suppliers']);
    expect(tabs.find((t) => t.key === 'suppliers')?.href).toBe('/master-data?tab=suppliers');
  });

  it('buildPagination：总页数、上一页/下一页链接保留 tab 与 q', () => {
    const p = buildPagination({ tab: 'staff', q: '张', page: 2, pageSize: 20, total: 45 });
    expect(p).toMatchObject({ page: 2, totalPages: 3, total: 45, hasPrev: true, hasNext: true });
    expect(p.prevHref).toBe('/master-data?tab=staff&q=%E5%BC%A0&page=1');
    expect(p.nextHref).toBe('/master-data?tab=staff&q=%E5%BC%A0&page=3');
    const one = buildPagination({ tab: 'departments', page: 1, pageSize: 20, total: 0 });
    expect(one).toMatchObject({ totalPages: 1, hasPrev: false, hasNext: false });
    expect(one.prevHref).toBe('/master-data?tab=departments&page=1');
  });

  it('行 VM：标题/状态/编辑链接/停用表单（停用带 expectedVersion 与幂等键）', () => {
    const d = departmentRow(toDepartmentView(DEPT_ROW));
    expect(d).toMatchObject({
      title: '影像科',
      statusLabel: '启用',
      statusTone: 'ok',
      editHref: '/master-data?tab=departments&edit=DEP-ABCDEF123456',
    });
    expect(d.deactivate).toEqual({
      action: '/master-data/departments/DEP-ABCDEF123456/deactivate',
      expectedVersion: 2,
      idempotencyKey: 'ssr-deact-departments-DEP-ABCDEF123456-v2',
    });
    const inactive = departmentRow(toDepartmentView({ ...DEPT_ROW, is_active: false }));
    expect(inactive).toMatchObject({ statusLabel: '已停用', statusTone: 'muted' });
    expect(inactive.deactivate).toBeNull();
    const st = staffRow(toStaffView(STAFF_ROW));
    expect(st).toMatchObject({ title: '李四（E001）', editHref: '/master-data?tab=staff&edit=STF-ABCDEF123456' });
    expect(st.rows).toEqual(
      expect.arrayContaining([
        { label: '工号', value: 'E001' },
        { label: '所属科室', value: '影像科' },
      ]),
    );
    expect(supplierRow(toSupplierView(SUPPLIER_ROW))).toMatchObject({
      title: '某医疗设备公司',
      editHref: '/master-data?tab=suppliers&edit=SUP-ABCDEF123456',
    });
    const dict = dictionaryRow(toDictionaryView(DICT_ROW));
    expect(dict).toMatchObject({ title: '影像设备', editHref: '/master-data?tab=dictionaries&edit=device_category%3Aimaging' });
    expect(dict.deactivate?.action).toBe('/master-data/dictionaries/device_category%3Aimaging/deactivate');
    const catRow = categoryRow(toCategoryView(CAT_ROW));
    expect(catRow).toMatchObject({ title: '影像设备', editHref: '/master-data?tab=categories&edit=imaging' });
    expect(catRow.rows).toEqual(
      expect.arrayContaining([
        { label: '分类编码', value: 'imaging' },
        { label: '所属台账', value: '医疗设备' },
      ]),
    );
    expect(categoryRow(toCategoryView({ ...CAT_ROW, id: 'nm_hvac', name: '空调通风', ledger_type: 'non_medical' })).rows).toEqual(
      expect.arrayContaining([{ label: '所属台账', value: '非医设备' }]),
    );
    expect(categoryRow(toCategoryView({ ...CAT_ROW, id: 'term_desktop', name: '台式电脑', ledger_type: 'terminal' })).rows).toEqual(
      expect.arrayContaining([{ label: '所属台账', value: '终端设备' }]),
    );
  });

  it('表单 VM：新增/编辑模式字段、action、expectedVersion、下拉选项', () => {
    const create = departmentForm('create', null, 'k1');
    expect(create).toMatchObject({ mode: 'create', action: '/master-data/departments', expectedVersion: null, idempotencyKey: 'k1' });
    expect(create.fields.find((f) => f.name === 'code')).toMatchObject({ readOnly: false, required: true });
    const edit = departmentForm('edit', toDepartmentView(DEPT_ROW), 'k2');
    expect(edit).toMatchObject({ mode: 'edit', action: '/master-data/departments/DEP-ABCDEF123456', expectedVersion: 2 });
    expect(edit.fields.find((f) => f.name === 'code')).toMatchObject({ value: 'RAD', readOnly: true });
    expect(edit.fields.find((f) => f.name === 'isActive')).toMatchObject({ type: 'checkbox', checked: true });

    const staffOpts = [{ id: 'DEP-ABCDEF123456', name: '影像科' }];
    const sf = staffForm('edit', toStaffView(STAFF_ROW), staffOpts, 'k');
    expect(sf.fields.find((f) => f.name === 'departmentId')).toMatchObject({ type: 'select' });
    expect(sf.fields.find((f) => f.name === 'departmentId')?.options).toEqual(
      expect.arrayContaining([{ value: 'DEP-ABCDEF123456', label: '影像科', selected: true }]),
    );
    expect(supplierForm('create', null, 'k')).toMatchObject({ action: '/master-data/suppliers' });
    expect(dictionaryForm('edit', toDictionaryView(DICT_ROW), 'k')).toMatchObject({
      action: '/master-data/dictionaries/device_category%3Aimaging',
      expectedVersion: 1,
    });
    const cf = categoryForm('create', null, 'k');
    expect(cf.fields.find((f) => f.name === 'id')).toMatchObject({ readOnly: false });
    const lt = cf.fields.find((f) => f.name === 'ledgerType');
    expect(lt).toMatchObject({ type: 'select', value: 'medical' });
    expect(lt?.options).toEqual([
      { value: 'medical', label: '医疗设备', selected: true },
      { value: 'non_medical', label: '非医设备', selected: false },
      { value: 'terminal', label: '终端设备', selected: false },
    ]);
    const cfEdit = categoryForm('edit', toCategoryView({ ...CAT_ROW, id: 'nm_hvac', name: '空调通风', ledger_type: 'non_medical' }), 'k');
    expect(cfEdit.fields.find((f) => f.name === 'id')).toMatchObject({ readOnly: true });
    expect(cfEdit.fields.find((f) => f.name === 'ledgerType')).toMatchObject({ value: 'non_medical' });
    expect(cfEdit.fields.find((f) => f.name === 'ledgerType')?.options?.find((o) => o.value === 'non_medical')).toMatchObject({ selected: true });
  });
});
