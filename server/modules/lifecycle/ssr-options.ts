/** lifecycle 下拉选项与 SSR 幂等键：设备/科室/供应商/启用中的维保计划。 */
import type { LifecycleSsrHost } from './ssr-host.js';
import * as instRepo from './repository-instruments.js';
import type { EquipmentOptionVm, NamedOptionVm, PlanOptionVm } from './vm-forms.js';

export async function equipmentOptions(svc: LifecycleSsrHost): Promise<EquipmentOptionVm[]> {
  const rows = await instRepo.listEquipmentOptions(svc.db());
  return rows.map((r) => ({ value: r.id, label: `${r.assetCode} · ${r.name}` }));
}
export async function departmentOptions(svc: LifecycleSsrHost): Promise<NamedOptionVm[]> {
  const rows = await instRepo.listDepartmentOptions(svc.db());
  return rows.map((r) => ({ value: r.id, label: r.name }));
}
export async function supplierOptions(svc: LifecycleSsrHost): Promise<NamedOptionVm[]> {
  const rows = await instRepo.listSupplierOptions(svc.db());
  return rows.map((r) => ({ value: r.id, label: r.name }));
}
export async function planOptions(svc: LifecycleSsrHost): Promise<PlanOptionVm[]> {
  const rows = await instRepo.listActiveMaintenancePlanOptions(svc.db());
  return rows.map((r) => ({ value: r.id, label: r.name }));
}
export function writeKey(id: string, userId: string, action: string, version: number): string {
  return `ssr-${id}-${userId}-${action}-v${version}`;
}
