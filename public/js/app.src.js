/**
 * 极简增强脚本源文件（esbuild target chrome109 → public/js/app.js；ES2019 语法，无内联脚本）。
 * 职责：标记 htmx 初始化状态；审批决策页快捷意见模板点击填入对应 textarea。
 * 渐进增强：无 JS 时页面仍可用。
 */
(function () {
  'use strict';

  function markHtmxReady() {
    const root = document.documentElement;
    const ready = typeof window.htmx !== 'undefined' && window.htmx.config.allowEval === false;
    root.setAttribute('data-htmx-ready', ready ? 'true' : 'false');
  }

  function bindQuickTemplates() {
    const buttons = document.querySelectorAll('[data-template][data-template-target]');
    for (let i = 0; i < buttons.length; i += 1) {
      const btn = buttons[i];
      btn.addEventListener('click', function () {
        const targetId = btn.getAttribute('data-template-target');
        const text = btn.getAttribute('data-template') || '';
        const field = targetId ? document.getElementById(targetId) : null;
        if (!field) return;
        field.value = text;
        if (typeof field.focus === 'function') field.focus();
        if (typeof field.dispatchEvent === 'function') field.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
  }

  function bindPrintTrigger() {
    const buttons = document.querySelectorAll('[data-print-trigger]');
    for (let i = 0; i < buttons.length; i += 1) {
      const btn = buttons[i];
      btn.addEventListener('click', function () {
        if (typeof window.print === 'function') window.print();
      });
    }
  }

  function init() {
    markHtmxReady();
    bindQuickTemplates();
    bindPrintTrigger();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
