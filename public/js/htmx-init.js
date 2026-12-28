/* htmx 1.9.12 固定初始化（外链，defer 置于 htmx.min.js 之后）：
 * - allowEval=false：禁止 hx-vals="js:..." 等 eval 行为，配合 CSP 无 unsafe-eval；
 * - allowScriptTags=false：禁止 htmx 执行注入的 <script>，配合 CSP 无 unsafe-inline；
 * - selfRequestsOnly=true：仅允许同源请求；
 * - historyCacheSize=0：不缓存历史快照。
 * 本文件为 ES2019 语法（es-check 校验），禁止内联 <script> 初始化。
 */
(function () {
  'use strict';
  if (typeof window.htmx === 'undefined') {
    return;
  }
  window.htmx.config.allowEval = false;
  window.htmx.config.allowScriptTags = false;
  window.htmx.config.selfRequestsOnly = true;
  window.htmx.config.historyCacheSize = 0;
  window.htmx.config.includeIndicatorStyles = false;
})();
