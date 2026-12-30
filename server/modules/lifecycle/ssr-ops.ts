/**
 * lifecycle SSR 页面视图模型装配 barrel（二）：报废申请/处置、借用/应急调配、备件库存/流水。
 * 实际实现拆分为 ssr-scrap.ts、ssr-loans.ts、ssr-parts.ts（各 ≤400 行）。
 */
export {
  scrapPage,
  scrapNewPage,
  scrapEditPage,
  saveScrapForm,
  scrapDetailPage,
} from './ssr-scrap.js';
export {
  loansPage,
  loanNewPage,
  saveLoanForm,
  loanDetailPage,
} from './ssr-loans.js';
export {
  sparePartsPage,
  sparePartNewPage,
  sparePartEditPage,
  saveSparePartForm,
  sparePartDetailPage,
  saveMovementForm,
} from './ssr-parts.js';
