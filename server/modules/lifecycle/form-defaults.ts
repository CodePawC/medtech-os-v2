/**
 * lifecycle SSR 动作/编辑表单的默认值还原：校验失败时按原始提交值重建表单字段，
 * 让用户看到已填内容与错误信息（不改变 hidden 字段/expectedVersion）。
 */
import type { LifecycleFormVm } from './vm-forms.js';

type Raw = Record<string, unknown> | undefined;

function str(raw: Raw, name: string): string | undefined {
  const v = raw?.[name];
  if (v === undefined || v === null) return undefined;
  return Array.isArray(v) ? String(v[0] ?? '') : String(v);
}

export function withFormValues(form: LifecycleFormVm, raw: Raw): LifecycleFormVm {
  if (!raw) return form;
  return {
    ...form,
    fields: form.fields.map((f) => {
      const v = str(raw, f.name);
      return v === undefined ? f : { ...f, value: v };
    }),
  };
}

export function withSelectValues(
  form: LifecycleFormVm,
  raw: Raw,
  keys: ReadonlyArray<string>,
): LifecycleFormVm {
  if (!raw) return form;
  const next = withFormValues(form, raw);
  return {
    ...next,
    fields: next.fields.map((f) => {
      if (!keys.includes(f.name) || f.options.length === 0) return f;
      const cur = str(raw, f.name) ?? f.value;
      return { ...f, value: cur, options: f.options.map((o) => ({ ...o, selected: o.value === cur })) };
    }),
  };
}
