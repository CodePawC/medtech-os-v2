/** 极简增强脚本源文件（esbuild target chrome109 → public/js/app.js；ES2019 语法，无内联脚本）。
 * 职责：标记 htmx 初始化状态；渐进增强，无 JS 时页面仍可用。
 */
(function () {
  'use strict';

  function markHtmxReady() {
    const root = document.documentElement;
    const ready = typeof window.htmx !== 'undefined' && window.htmx.config.allowEval === false;
    root.setAttribute('data-htmx-ready', ready ? 'true' : 'false');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', markHtmxReady);
  } else {
    markHtmxReady();
  }
})();
