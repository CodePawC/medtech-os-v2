/**
 * projects 模块装配入口（app.ts 只调用本函数，保持 app.ts ≤150 行）：
 * 创建 ProjectsService（构造不访问 DB，pool 由调用方注入；单测不传 pool 也能 ready）+ ProjectsPageService，
 * 并注册 API 路由（projects/tenders）与 SSR 页面（projects/key-projects/tenders）。
 */
import type pg from 'pg';
import type { AppInstance } from '../../shared/types.js';
import type { EventBus } from '../../kernel/event-bus.js';
import { ProjectsService } from './service.js';
import { ProjectsPageService } from './page-service.js';
import { registerProjectsRoutes } from './routes-projects.js';
import { registerTenderRoutes } from './routes-tender.js';
import { registerProjectsPages } from './pages.js';
import { registerTenderPages } from './pages-tender.js';

export interface ProjectsModuleDeps {
  readonly pool?: pg.Pool;
  readonly eventBus?: EventBus;
  readonly projectsService?: ProjectsService;
}

export async function registerProjectsModule(app: AppInstance, deps: ProjectsModuleDeps): Promise<ProjectsService> {
  const eventBus = deps.eventBus ?? app.eventBus;
  const projectsService =
    deps.projectsService ??
    new ProjectsService({
      pool: deps.pool as pg.Pool,
      broadcast: eventBus ? (ev) => { eventBus.publish(ev); } : undefined,
    });
  const pagesService = new ProjectsPageService(projectsService, deps.pool as pg.Pool);
  await registerProjectsRoutes(app, { projectsService });
  await registerTenderRoutes(app, { projectsService });
  await registerProjectsPages(app, { pagesService });
  await registerTenderPages(app, { pagesService });
  return projectsService;
}

export type { ProjectsService };
