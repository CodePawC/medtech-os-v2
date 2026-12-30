import { expect, type Page } from '@playwright/test';
import { assertNoHorizontalOverflow, assertTouchTargets, assertCleanHtml } from './approvals-helpers.js';

/**
 * S4 前端基线 e2e：手机端响应式基线（360/390/768 三档，单断点 ≤768px）。
 * 断言：无横向溢出、底部导航可见且热区 ≥44px、主要可交互控件热区 ≥44px、干净 HTML（无内联脚本/样式/hx-on）。
 * 登录/夹具由调用方 spec 负责；本 helper 只读页面与视口。
 */

export const MOBILE_VIEWPORTS = [
  { width: 360, height: 844 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
] as const;

/** 底部导航：≤768px 可见、≥4 个链接（首页/审批/设备/档案，含工单时 5 个）、全部 ≥44px、不含 nav.tabs/.tab 类。 */
export async function assertBottomNav(page: Page, label: string): Promise<void> {
  const nav = page.locator('nav.bottom-nav');
  await expect(nav, `${label}: 底部导航应可见`).toBeVisible();
  const links = nav.locator('a');
  expect(await links.count(), `${label}: 底部导航链接数`).toBeGreaterThanOrEqual(4);
  const boxes = await links.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { href: el.getAttribute('href') ?? '', w: Math.round(r.width), h: Math.round(r.height), visible: r.width > 0 && r.height > 0 };
    }),
  );
  for (const b of boxes) {
    expect(b.visible, `${label}: 底部导航链接不可见 ${b.href}`).toBe(true);
    expect(b.w, `${label}: 底部导航热区宽度不足 ${b.href} ${b.w}px`).toBeGreaterThanOrEqual(44);
    expect(b.h, `${label}: 底部导航热区高度不足 ${b.href} ${b.h}px`).toBeGreaterThanOrEqual(44);
  }
  // 底部导航不得复用 nav.tabs / .tab 类（避免与页面标签页断言冲突）
  expect(await nav.evaluate((el) => el.classList.contains('tabs') || el.classList.contains('tab'))).toBe(false);
  expect(await nav.locator('.tab').count()).toBe(0);
  // 固定底部，不遮挡页面底部：body 有 padding-bottom
  const paddingBottom = await page.evaluate(() => Number.parseFloat(getComputedStyle(document.body).paddingBottom || '0'));
  expect(paddingBottom, `${label}: body 未预留底部导航高度`).toBeGreaterThanOrEqual(44);
}

/** 桌面宽度（>768px）底部导航应隐藏。 */
export async function assertBottomNavHidden(page: Page, label: string): Promise<void> {
  await expect(page.locator('nav.bottom-nav'), `${label}: 桌面端底部导航应隐藏`).toBeHidden();
}

/** 单页响应式基线：无横向溢出 + 热区 ≥44px + 底部导航 + 干净 HTML。 */
export async function assertMobileBaseline(page: Page, label: string): Promise<void> {
  await assertNoHorizontalOverflow(page, label);
  await assertTouchTargets(page, label);
  await assertBottomNav(page, label);
  await assertCleanHtml(page, label);
}
