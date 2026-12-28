/** 密码强度策略（蓝图 §2.5：首次强制改密；≥12 位，含大小写/数字/特殊字符至少三类）。 */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 256;

/** 返回错误提示；通过返回 null。 */
export function validatePasswordStrength(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return `密码长度至少 ${PASSWORD_MIN_LENGTH} 位`;
  if (password.length > PASSWORD_MAX_LENGTH) return `密码长度不能超过 ${PASSWORD_MAX_LENGTH} 位`;
  let classes = 0;
  if (/[a-z]/.test(password)) classes += 1;
  if (/[A-Z]/.test(password)) classes += 1;
  if (/[0-9]/.test(password)) classes += 1;
  if (/[^A-Za-z0-9]/.test(password)) classes += 1;
  if (classes < 3) return '密码需包含大写字母、小写字母、数字、特殊字符中的至少三类';
  const lower = password.toLowerCase();
  if (['password', '123456', 'qwerty', 'admin', 'medtech'].some((w) => lower.includes(w))) return '密码过于简单';
  return null;
}
