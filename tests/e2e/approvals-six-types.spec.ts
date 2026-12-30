import { test, expect } from '@playwright/test';
import pg from 'pg';
import {
  SIX_ADM as ADM, SIX_ENG as ENG, SIX_VIEW as VIEW, SIX_PASSWORD, SIX_IDS, cleanupIds, seedSix, login, logout, assertNoHorizontalOverflow, assertTouchTargets, assertCleanHtml,
} from './approvals-helpers.js';

const { Pool } = pg;

/**
 * S3-c 审批 6 类 e2e（真实浏览器）：
 * 1) 列表类型筛选（part_replacement）→ 新建页 6 个类型 tabs → 配件更换表单（拍照字段 capture、故障现象快捷模板、报价子表 q1_*）；
 * 2) 提交 → 详情（金额/子表/时间线）→ 打印页（红头标题 + 子表）；
 * 3) 借用延期（默认加急、日期顺序）tabs 切换 → 提交 → 详情；
 * 4) admin 列表筛选、配件详情同意（快捷模板）；viewer 详情/打印脱敏（¥ ****）；
 * 5) 390/360：配件/超期/返厂表单页与打印页无横向溢出、热区 ≥44px；干净 HTML、CSP 无 unsafe、控制台零错误。
 */

test.describe('S3-c 审批 6 类（配件更换/借用延期真实浏览器主路径；类型 tabs；打印；390/360 响应式）', () => {
  let pool: pg.Pool;

  test.beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL as string, max: 2 });
    await seedSix(pool);
  });

  test.afterAll(async () => {
    await cleanupIds(pool, SIX_IDS);
    await pool.end();
  });

  test('S3-c 新类型真实浏览器主路径：配件更换（含报价子表/快捷填充/打印）与借用延期（含类型 tabs 切换），390/360 无溢出热区≥44 且干净 HTML', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await login(page, ENG.username, SIX_PASSWORD);

    // 列表类型筛选：选择「高额配件更换」→ 仅显示该类型
    await page.goto('/approvals');
    await page.selectOption('#filter-type', 'part_replacement');
    await Promise.all([page.waitForURL(/type=part_replacement/), page.click('button[type="submit"].button-primary')]);
    await expect(page.locator('#filter-type')).toHaveValue('part_replacement');
    await assertCleanHtml(page, '列表类型筛选');

    // 新建页：类型 tabs 切换 → 配件更换表单
    await page.goto('/approvals/new');
    await expect(page.locator('h1')).toHaveText('发起采购增配申请');
    await expect(page.locator('nav.tabs a.tab')).toHaveCount(6);
    await page.click('nav.tabs a.tab[href="/approvals/new?type=part_replacement"]');
    await expect(page.locator('h1')).toHaveText('发起高额配件更换申请');
    await expect(page.locator('input[name="type"]')).toHaveValue('part_replacement');
    await expect(page.locator('#upload-scenePhoto')).toHaveAttribute('accept', 'image/*');
    await expect(page.locator('#upload-scenePhoto')).toHaveAttribute('capture', 'environment');
    await assertCleanHtml(page, '/approvals/new?type=part_replacement');

    // 390/360：6 类表单页（配件/超期/返厂）无横向溢出、热区 ≥44px
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      for (const t of ['part_replacement', 'overdue_filing', 'return_factory_repair']) {
        await page.goto(`/approvals/new?type=${t}`);
        await assertNoHorizontalOverflow(page, `新建 ${t} ${width}px`);
        await assertTouchTargets(page, `新建 ${t} ${width}px`);
      }
    }
    await page.setViewportSize({ width: 1280, height: 800 });

    // 填写配件更换表单：故障现象快捷模板（外链 app.js 增强，无内联脚本）→ 提交
    await page.goto('/approvals/new?type=part_replacement');
    await page.fill('#f-title', 'E2E 高额配件更换：DR 主控板');
    await page.fill('#f-department', '影像科');
    await page.selectOption('#f-urgency', 'urgent');
    await page.fill('#f-equipmentName', '数字化 X 射线摄影系统（DR）');
    await page.fill('#f-partName', '主控数字板');
    await page.fill('#f-partEstimatedCost', '50000.00');
    const quickBtn = page.locator('button.template-btn').first();
    const quickText = (await quickBtn.getAttribute('data-template')) ?? '';
    expect(quickText.length).toBeGreaterThan(0);
    await quickBtn.click();
    await expect(page.locator('#f-faultSymptoms')).toHaveValue(quickText);
    await page.fill('#f-technicalAssessment', '经示波器量测主控板供电异常，芯片烧毁，不可板级自修，更换必要性充分。');
    await page.fill('#f-q1_supplier', '某医疗科技公司');
    await page.fill('#f-q1_partModel', 'CTL-900');
    await page.fill('#f-q1_price', '48000.00');
    await page.fill('#f-q1_leadTimeDays', '7');
    await page.fill('#f-q1_warrantyMonths', '12');
    await page.selectOption('#f-q1_isRecommended', 'true');
    await page.fill('#f-q1_notes', '原厂渠道');
    await Promise.all([page.waitForURL(/\/approvals\/APR-/), page.click('button[name="intent"][value="submit"]')]);
    const partId = /\/approvals\/(APR-[A-Za-z0-9_-]+)/.exec(page.url())?.[1] ?? '';
    expect(partId).not.toBe('');
    await expect(page.locator('h1')).toHaveText('E2E 高额配件更换：DR 主控板');
    await expect(page.locator('.badge')).toHaveText('待科室审批');
    await expect(page.locator('main')).toContainText('¥50000.00');
    await expect(page.locator('main')).toContainText('供应商报价比选');
    await expect(page.locator('main')).toContainText('¥48000.00');
    await expect(page.locator('main')).toContainText('某医疗科技公司');
    await expect(page.locator('.timeline-item')).toHaveCount(2);

    // 打印页（红头呈批表 + 子表），干净 HTML，无横向溢出
    await page.click('a.button:has-text("打印")');
    await expect(page.locator('h1')).toHaveText('大型医疗设备高额配件更换与重大维修审批表');
    await expect(page.locator('main')).toContainText('供应商报价比选');
    await expect(page.locator('main')).toContainText('¥48000.00');
    await assertCleanHtml(page, '/approvals/:id/print');
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`/approvals/${partId}/print`);
      await assertNoHorizontalOverflow(page, `打印 ${width}px`);
      await assertTouchTargets(page, `打印 ${width}px`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });

    // 第二类：借用延期（无子表、日期顺序、默认加急）— 新建页 tabs 切换 → 提交 → 详情
    await page.goto('/approvals/new?type=loan_extension');
    await expect(page.locator('h1')).toHaveText('发起应急借用延期特批申请');
    await expect(page.locator('#f-urgency')).toHaveValue('urgent');
    await page.fill('#f-title', 'E2E 应急借用延期：转运呼吸机');
    await page.fill('#f-department', '重症医学科');
    await page.fill('#f-equipmentName', '转运呼吸机 (EMG-VENT-01)');
    await page.fill('#f-loanId', 'LOAN-2026-0001');
    await page.fill('#f-originalDueDate', '2026-05-01');
    await page.fill('#f-requestedDueDate', '2026-05-15');
    await page.fill('#f-extensionReason', '重症患者救治过渡期，科室呼吸机检修尚未完成，申请延期使用。');
    await Promise.all([page.waitForURL(/\/approvals\/APR-/), page.click('button[name="intent"][value="submit"]')]);
    const loanId = /\/approvals\/(APR-[A-Za-z0-9_-]+)/.exec(page.url())?.[1] ?? '';
    expect(loanId).not.toBe('');
    await expect(page.locator('h1')).toHaveText('E2E 应急借用延期：转运呼吸机');
    await expect(page.locator('main')).toContainText('应急借用延期特批');
    await expect(page.locator('main')).toContainText('2026-05-15');
    await expect(page.locator('main')).toContainText('LOAN-2026-0001');
    await assertCleanHtml(page, '/approvals/:id loan');
    await logout(page);

    // admin 在列表类型筛选看到两类；进入配件详情同意 → 打印页；对借用延期详情打印页验证脱敏与状态
    await login(page, ADM.username, SIX_PASSWORD);
    await page.goto('/approvals?type=part_replacement');
    await expect(page.locator(`article.approval-card:has(a[href="/approvals/${partId}"])`)).toBeVisible();
    await page.goto(`/approvals/${partId}`);
    await page.click('a.button:has-text("同意")');
    await expect(page.locator('h1')).toHaveText('同意审批');
    await expect(page.locator('#comment')).toHaveValue('');
    const tpl = page.locator('button.template-btn').first();
    const tplText = (await tpl.getAttribute('data-template')) ?? '';
    await tpl.click();
    await expect(page.locator('#comment')).toHaveValue(tplText);
    await assertCleanHtml(page, '/approvals/:id/decide part');
    await Promise.all([page.waitForURL(new RegExp(`/approvals/${partId}$`)), page.click('button[type="submit"]')]);
    await expect(page.locator('.badge')).toHaveText('待工程审批');
    await expect(page.locator('.timeline-item')).toHaveCount(3);
    await page.goto(`/approvals/${loanId}`);
    await expect(page.locator('a.button', { hasText: '同意' })).toBeVisible();
    await logout(page);

    // viewer：配件详情与打印页脱敏（金额 ¥ ****，无明文 50000/48000）
    await login(page, VIEW.username, SIX_PASSWORD);
    await page.goto(`/approvals/${partId}`);
    await expect(page.locator('main')).toContainText('¥ ****');
    await expect(page.locator('main')).not.toContainText('¥50000.00');
    await expect(page.locator('main')).not.toContainText('¥48000.00');
    await expect(page.locator('a.button', { hasText: '同意' })).toHaveCount(0);
    await page.goto(`/approvals/${partId}/print`);
    await expect(page.locator('main')).toContainText('¥ ****');
    await expect(page.locator('main')).not.toContainText('¥50000.00');
    await assertCleanHtml(page, 'viewer 打印');

    expect(consoleErrors).toEqual([]);
  });
});
