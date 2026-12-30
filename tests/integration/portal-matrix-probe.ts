/**
 * RBAC 权限矩阵探针：门户与供应商协同（S5 P1 portal）的 concretePath / payloadFor 分支。
 * 仅返回合法格式但不存在于库中的 ID 与合法形状的探针载荷；鉴权先于业务 400/404，不产生写入。
 */
export function portalConcretePath(path: string): string | null {
  if (
    path.includes('/portal/suppliers/:id') ||
    path.includes('/portal/supplier/orders/:id') ||
    path.includes('/portal/supplier/messages/:id') ||
    path.includes('/portal/orders/:id') ||
    path.includes('/portal/invoices/:id') ||
    path.includes('/portal/messages/:id') ||
    path.includes('/portal/feedback/:id')
  ) {
    let p = path
      .replace('/portal/suppliers/:id', '/portal/suppliers/PSP-00000000000000000000')
      .replace('/portal/supplier/orders/:id', '/portal/supplier/orders/POR-00000000000000000000')
      .replace('/portal/supplier/messages/:id', '/portal/supplier/messages/PMS-00000000000000000000')
      .replace('/portal/orders/:id', '/portal/orders/POR-00000000000000000000')
      .replace('/portal/invoices/:id', '/portal/invoices/PIN-00000000000000000000')
      .replace('/portal/messages/:id', '/portal/messages/PMS-00000000000000000000')
      .replace('/portal/feedback/:id', '/portal/feedback/PFB-00000000000000000000');
    if (path.includes('/contents/:id')) p = p.replace('/contents/:id', '/contents/PUC-00000000000000000000');
    if (path.includes('/announcements/:id')) p = p.replace('/announcements/:id', '/announcements/PAN-00000000000000000000');
    return p;
  }
  if (path.startsWith('/api/v2/portal/contents/:id') || path.startsWith('/portal/contents/:id') || path === '/portal/contents/:id/edit') {
    return path
      .replace('/api/v2/portal/contents/:id', '/api/v2/portal/contents/PUC-00000000000000000000')
      .replace('/portal/contents/:id', '/portal/contents/PUC-00000000000000000000');
  }
  if (path.startsWith('/api/v2/portal/announcements/:id') || path.startsWith('/portal/announcements/:id')) {
    return path
      .replace('/api/v2/portal/announcements/:id', '/api/v2/portal/announcements/PAN-00000000000000000000')
      .replace('/portal/announcements/:id', '/portal/announcements/PAN-00000000000000000000');
  }
  if (path === '/portal/public/contents/:slug') return '/portal/public/contents/probe-nonexistent-slug';
  if (path === '/api/v2/public/contents/:slug') return '/api/v2/public/contents/probe-nonexistent-slug';
  if (path === '/api/v2/public/announcements/:id') return '/api/v2/public/announcements/PAN-00000000000000000000';
  if (path === '/portal/public/announcements/:id') return '/portal/public/announcements/PAN-00000000000000000000';
  return null;
}

export function portalPayloadFor(path: string, role: string | null): unknown | null {
  const key = `matrix-${role ?? 'anon'}`;
  if (path === '/api/v2/portal/contents' || path === '/portal/contents') {
    return { section: 'hospital_intro', slug: `probe-${role ?? 'anon'}`, title: '权限矩阵探针内容', summary: '', body: '探针内容正文', sortOrder: 1, _idempotencyKey: key };
  }
  if (path === '/api/v2/portal/contents/:id' || path === '/portal/contents/:id' || path === '/portal/contents/:id/publish' || path === '/api/v2/portal/contents/:id/publish') {
    return { expectedVersion: 1, section: 'hospital_intro', slug: `probe-${role ?? 'anon'}`, title: '权限矩阵探针内容', summary: '', body: '探针内容正文', sortOrder: 1, _idempotencyKey: key };
  }
  if (path === '/api/v2/portal/announcements' || path === '/portal/announcements') {
    return { title: '权限矩阵探针公告', audience: 'public', category: 'notice', summary: '', body: '探针公告正文', isPinned: false, publishAt: '', expireAt: '', _idempotencyKey: key };
  }
  if (path === '/api/v2/portal/announcements/:id' || path === '/portal/announcements/:id' || path.endsWith('/announcements/:id/publish') || path.endsWith('/announcements/:id/archive')) {
    return { expectedVersion: 1, title: '权限矩阵探针公告', audience: 'public', category: 'notice', summary: '', body: '探针公告正文', isPinned: false, publishAt: '', expireAt: '', _idempotencyKey: key };
  }
  if (path === '/api/v2/portal/contacts' || path === '/portal/contacts') {
    return { name: '权限矩阵探针渠道', department: '医学装备科', phone: '0000-00000000', email: 'probe@example.invalid', serviceHours: '工作日 08:00-17:30', sortOrder: 9, _idempotencyKey: key };
  }
  if (path === '/api/v2/portal/suppliers' || path === '/portal/suppliers') {
    return { supplierId: 'SUP-00000000000000000000', displayName: '权限矩阵探针供应商', contactName: '探针联系人', contactPhone: '0000-00000000', contactEmail: 'probe@example.invalid', serviceRegion: '本地', businessScope: '探针范围', _idempotencyKey: key };
  }
  if (path.endsWith('/portal/suppliers/:id/accounts')) return { userId: 'USR-T-ENG', title: '探针职务', _idempotencyKey: key };
  if (path === '/api/v2/portal/qualifications' || path === '/portal/suppliers/:id/qualifications' || path === '/portal/supplier/qualifications' || path === '/api/v2/portal/supplier/qualifications') {
    return { supplierId: 'SUP-00000000000000000000', certType: 'business_license', certNo: `PROBE-${role ?? 'anon'}`, issuedOn: '2026-01-01', expiresAt: '2027-01-01', remark: '', _idempotencyKey: key };
  }
  if (path === '/api/v2/portal/orders' || path === '/portal/suppliers/:id/orders') {
    return { supplierId: 'SUP-00000000000000000000', orderNo: `PO-${role ?? 'anon'}`, title: '探针订单', amount: '100.00', expectedDeliveryAt: '', note: '', _idempotencyKey: key };
  }
  if (path === '/api/v2/portal/contracts' || path === '/portal/suppliers/:id/contracts') {
    return { supplierId: 'SUP-00000000000000000000', contractNo: `PC-${role ?? 'anon'}`, title: '探针合同', amount: '100.00', startsOn: '2026-01-01', endsOn: '2026-12-31', note: '', _idempotencyKey: key };
  }
  if (path === '/api/v2/portal/invoices' || path === '/portal/suppliers/:id/invoices' || path === '/api/v2/portal/supplier/invoices' || path === '/portal/supplier/invoices') {
    return { supplierId: 'SUP-00000000000000000000', orderId: '', invoiceNo: `PI-${role ?? 'anon'}`, amount: '100.00', issuedOn: '2026-01-01', dueOn: '2026-12-31', note: '', _idempotencyKey: key };
  }
  if (path.endsWith('/portal/orders/:id/transition') || path.endsWith('/portal/supplier/orders/:id/transition') || path.endsWith('/portal/invoices/:id/transition')) {
    return { action: 'confirm', expectedVersion: 1, _idempotencyKey: key };
  }
  if (path === '/portal/suppliers/:id/messages' || path === '/api/v2/portal/supplier/messages' || path === '/portal/supplier/messages') {
    return { supplierId: 'SUP-00000000000000000000', category: 'general', subject: '探针留言', body: '探针留言正文', _idempotencyKey: key };
  }
  if (path.endsWith('/portal/messages/:id/replies') || path.endsWith('/portal/supplier/messages/:id/replies')) return { body: '探针回复正文', _idempotencyKey: key };
  if (path === '/api/v2/portal/supplier/feedback' || path === '/portal/supplier/feedback') return { category: 'general', subject: '探针反馈', content: '探针反馈正文', _idempotencyKey: key };
  if (path === '/portal/feedback/:id/actions') return { action: 'process', handlingNote: '探针处理说明', expectedVersion: 1, _idempotencyKey: key };
  return null;
}
