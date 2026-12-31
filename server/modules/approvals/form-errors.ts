/**
 * approvals SSR 表单校验错误文案（纯函数，供 pages.ts 的 POST /approvals 与 POST /approvals/:id 共用）：
 * - 把 zod issues 的 path 末级字段名通过当前审批类型 def.fields 的 label 映射为中文标签；
 * - 生成「请检查必填项与格式：字段（规则）；…」，最多列前 3 个字段，其余「等 N 项」；
 * - root 级 issue（如 strict 未知 key，path 为空）或无法映射字段时回退通用文案；
 * - 保持「请检查必填项与格式」前缀兼容既有测试断言。
 */
import type { z } from 'zod';
import { APPROVAL_TYPE_DEFINITIONS, type ApprovalType } from './definitions/index.js';
import type { ApprovalTypeDefinition, FieldMeta } from './definitions/shared.js';

export const FORM_ERROR_PREFIX = '请检查必填项与格式：';
export const FORM_ERROR_FALLBACK = '请检查必填项与格式（金额最多两位小数，数量/比价家数为正整数）';

const MAX_LISTED = 3;

type Issue = z.core.$ZodIssue;

const QUOTE_FIELD_LABELS: Record<string, string> = {
  supplier: '报价供应商',
  partModel: '报价配件型号',
  price: '报价单价（元）',
  leadTimeDays: '报价交货周期（天）',
  warrantyMonths: '报价质保期（月）',
  isRecommended: '是否推荐',
  notes: '报价备注',
};

function labelOf(def: ApprovalTypeDefinition, name: string): string {
  const f = def.fields.find((x: FieldMeta) => x.name === name);
  if (f) return f.label;
  const quote = /^q(\d+)_(.+)$/.exec(name);
  if (quote) {
    const base = quote[2] ?? '';
    return `报价${quote[1] ?? ''} ${QUOTE_FIELD_LABELS[base] ?? base}`;
  }
  return name;
}

function moneyRule(): string {
  return '金额最多 12 位整数、2 位小数';
}

function ruleOf(def: ApprovalTypeDefinition, name: string, issue: Issue): string {
  const field = def.fields.find((x: FieldMeta) => x.name === name);
  switch (issue.code) {
    case 'too_small': {
      if (issue.origin === 'string') {
        const min = Number(issue.minimum);
        if (min <= 1) return '必填';
        if (field?.type === 'textarea') return `不少于 ${min} 字`;
        return `不少于 ${min} 个字符`;
      }
      if (issue.origin === 'number' || issue.origin === 'int') {
        const min = Number(issue.minimum);
        const max = field?.max;
        if (max !== undefined) return `需为 ${min}–${max} 的整数`;
        return min > 0 ? `需为不小于 ${min} 的数字` : '不能为负数';
      }
      return '取值过小';
    }
    case 'too_big': {
      if (issue.origin === 'string') return `不超过 ${Number(issue.maximum)} 个字符`;
      if (issue.origin === 'number' || issue.origin === 'int') {
        const min = field?.min ?? 0;
        return `需为 ${min}–${Number(issue.maximum)} 的整数`;
      }
      return '取值过大';
    }
    case 'invalid_type': {
      if (issue.expected === 'int') return '需为整数';
      if (issue.expected === 'number') return '需为数字';
      if (issue.expected === 'string') return '必填';
      return '格式不正确';
    }
    case 'invalid_value':
      return '选项无效';
    case 'invalid_union': {
      if (field?.type === 'money') return moneyRule();
      if (field?.type === 'number') return '需为数字';
      return '格式不正确';
    }
    case 'custom': {
      const msg = issue.message ?? '';
      if (msg.includes('金额格式不正确') || msg.includes('最多 12 位整数')) return moneyRule();
      if (msg.includes('日期')) return '日期格式应为 YYYY-MM-DD';
      if (msg.includes('必填')) return msg.replace(/必填（[^）]*）/, '必填');
      return msg || '格式不正确';
    }
    case 'unrecognized_keys':
      return '包含未识别的字段';
    case 'invalid_format': {
      const msg = issue.message ?? '';
      if (msg.includes('必填')) return '必填';
      if (field?.type === 'date') return '日期格式应为 YYYY-MM-DD';
      return '格式不正确';
    }
    default:
      return '格式不正确';
  }
}

/**
 * 由 zod issues 生成表单错误文案；无可用字段 issue 时返回 null（调用方回退通用文案）。
 */
export function formatFormIssues(def: ApprovalTypeDefinition, issues: readonly Issue[]): string | null {
  const named = issues.filter((i) => i.path.length > 0);
  if (named.length === 0) return null;
  const seen = new Set<string>();
  const parts: string[] = [];
  let total = 0;
  for (const issue of named) {
    const name = String(issue.path[issue.path.length - 1]);
    if (seen.has(name)) continue;
    seen.add(name);
    total += 1;
    if (parts.length >= MAX_LISTED) continue;
    parts.push(`${labelOf(def, name)}（${ruleOf(def, name, issue)}）`);
  }
  const more = total > MAX_LISTED ? ` 等 ${total} 项` : '';
  return `${FORM_ERROR_PREFIX}${parts.join('；')}${more}`;
}

/** 校验失败文案入口：按当前审批类型把 zod issues 映射为具体字段提示；无法映射时回退通用文案。 */
export function formatFormError(type: ApprovalType, issues: readonly Issue[]): string {
  return formatFormIssues(APPROVAL_TYPE_DEFINITIONS[type], issues) ?? FORM_ERROR_FALLBACK;
}
