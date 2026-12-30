/**
 * portal 公开门户写命令（portal:write，仅 admin）：内容页创建/编辑/发布、公告创建/编辑/发布/归档、联系渠道创建。
 * 全部经 runCommand：事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox 同事务。
 */
import { runCommand } from '../../kernel/command.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { PORTAL_COMMANDS, PORTAL_ENTITIES, PORTAL_ID_PREFIX } from './constants.js';
import * as repo from './repository-writes.js';
import * as readRepo from './repository.js';
import type { CommandResultRef, RequestCtx } from './types.js';
import type {
  CreateAnnouncementBody,
  CreateContactBody,
  CreateContentBody,
  UpdateAnnouncementBody,
  UpdateContentBody,
} from './schema-admin.js';
import {
  PortalCommandBase,
  baseCtx,
  invalidTransition,
  mapWriteError,
  newPortalId,
  portalNotFound,
  versionConflict,
} from './command-helpers.js';

export class PortalPublicCommands extends PortalCommandBase {
  async createContent(principal: RequestPrincipal, body: CreateContentBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), slug: body.slug, section: body.section, title: body.title, summary: body.summary, body: body.body, sortOrder: body.sortOrder },
      {
        name: PORTAL_COMMANDS.CONTENT_CREATE,
        async execute(tx, cmd) {
          const id = newPortalId(PORTAL_ID_PREFIX.CONTENT);
          try {
            await repo.insertContent(tx.client, {
              id,
              slug: cmd.slug,
              section: cmd.section,
              title: cmd.title,
              summary: cmd.summary,
              body: cmd.body,
              sortOrder: cmd.sortOrder,
              createdBy: principal.userId,
            });
          } catch (err) {
            mapWriteError(err, '内容 slug 已存在');
          }
          await tx.audit({
            action: 'portal.contents.create',
            entity: PORTAL_ENTITIES.CONTENT,
            entityId: id,
            entityVersion: 1,
            summary: '新建公开门户内容（草稿）',
            detail: { slug: cmd.slug, section: cmd.section, title: cmd.title },
          });
          await tx.outbox({
            eventType: 'portal.content.created',
            entity: PORTAL_ENTITIES.CONTENT,
            entityId: id,
            entityVersion: 1,
            payload: { section: cmd.section, slug: cmd.slug, isPublished: false },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async updateContent(principal: RequestPrincipal, id: string, body: UpdateContentBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), contentId: id, expectedVersion: body.expectedVersion, slug: body.slug, section: body.section, title: body.title, summary: body.summary, body: body.body, sortOrder: body.sortOrder },
      {
        name: PORTAL_COMMANDS.CONTENT_UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<readRepo.PublicContentRow>('portal_public_contents', cmd.contentId);
          if (!locked) throw portalNotFound('门户内容不存在');
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          const fields = repo.contentFieldsSet({ slug: cmd.slug, section: cmd.section, title: cmd.title, summary: cmd.summary, body: cmd.body, sortOrder: cmd.sortOrder });
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('portal_public_contents', cmd.contentId, locked.version, `${fields.setSql}, updated_by = $${fields.params.length + 3}`, [
              ...fields.params,
              principal.userId,
            ]);
          } catch (err) {
            mapWriteError(err, '内容 slug 已存在');
          }
          await tx.audit({
            action: 'portal.contents.update',
            entity: PORTAL_ENTITIES.CONTENT,
            entityId: cmd.contentId,
            entityVersion: newVersion,
            summary: '编辑公开门户内容',
            detail: { slug: cmd.slug, section: cmd.section, title: cmd.title },
          });
          await tx.outbox({
            eventType: 'portal.content.updated',
            entity: PORTAL_ENTITIES.CONTENT,
            entityId: cmd.contentId,
            entityVersion: newVersion,
            payload: { section: cmd.section, slug: cmd.slug, isPublished: locked.is_published },
          });
          return { id: cmd.contentId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async publishContent(principal: RequestPrincipal, id: string, expectedVersion: number, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), contentId: id, expectedVersion },
      {
        name: PORTAL_COMMANDS.CONTENT_PUBLISH,
        async execute(tx, cmd) {
          const locked = await tx.lockById<readRepo.PublicContentRow>('portal_public_contents', cmd.contentId);
          if (!locked) throw portalNotFound('门户内容不存在');
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.is_published) throw invalidTransition('内容已发布');
          const nowIso = new Date().toISOString();
          const fields = repo.contentPublishFieldsSet(nowIso, 3);
          const newVersion = await tx.updateWithVersion(
            'portal_public_contents',
            cmd.contentId,
            locked.version,
            `${fields.setSql}, updated_by = $${fields.params.length + 3}`,
            [...fields.params, principal.userId],
          );
          await tx.audit({
            action: 'portal.contents.publish',
            entity: PORTAL_ENTITIES.CONTENT,
            entityId: cmd.contentId,
            entityVersion: newVersion,
            summary: '发布公开门户内容',
            detail: { slug: locked.slug, section: locked.section },
          });
          await tx.outbox({
            eventType: 'portal.content.published',
            entity: PORTAL_ENTITIES.CONTENT,
            entityId: cmd.contentId,
            entityVersion: newVersion,
            payload: { slug: locked.slug, section: locked.section, isPublished: true },
          });
          return { id: cmd.contentId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async createAnnouncement(principal: RequestPrincipal, body: CreateAnnouncementBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), audience: body.audience, category: body.category, title: body.title, summary: body.summary, body: body.body, isPinned: body.isPinned, publishAt: body.publishAt, expireAt: body.expireAt },
      {
        name: PORTAL_COMMANDS.ANNOUNCEMENT_CREATE,
        async execute(tx, cmd) {
          const id = newPortalId(PORTAL_ID_PREFIX.ANNOUNCEMENT);
          try {
            await repo.insertAnnouncement(tx.client, {
              id,
              audience: cmd.audience,
              category: cmd.category,
              title: cmd.title,
              summary: cmd.summary,
              body: cmd.body,
              isPinned: cmd.isPinned,
              publishAt: cmd.publishAt,
              expireAt: cmd.expireAt,
              createdBy: principal.userId,
            });
          } catch (err) {
            mapWriteError(err, '公告数据重复或不合法');
          }
          await tx.audit({
            action: 'portal.announcements.create',
            entity: PORTAL_ENTITIES.ANNOUNCEMENT,
            entityId: id,
            entityVersion: 1,
            summary: '新建门户公告草稿',
            detail: { audience: cmd.audience, category: cmd.category, title: cmd.title, isPinned: cmd.isPinned },
          });
          await tx.outbox({
            eventType: 'portal.announcement.created',
            entity: PORTAL_ENTITIES.ANNOUNCEMENT,
            entityId: id,
            entityVersion: 1,
            payload: { status: 'draft', audience: cmd.audience, category: cmd.category, isPinned: cmd.isPinned },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async updateAnnouncement(principal: RequestPrincipal, id: string, body: UpdateAnnouncementBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), announcementId: id, expectedVersion: body.expectedVersion, audience: body.audience, category: body.category, title: body.title, summary: body.summary, body: body.body, isPinned: body.isPinned, publishAt: body.publishAt, expireAt: body.expireAt },
      {
        name: PORTAL_COMMANDS.ANNOUNCEMENT_UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<readRepo.AnnouncementRow>('portal_announcements', cmd.announcementId);
          if (!locked) throw portalNotFound('公告不存在');
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status === 'archived') throw invalidTransition('已归档公告为只读，不可编辑');
          const fields = repo.announcementFieldsSet({
            audience: cmd.audience,
            category: cmd.category,
            title: cmd.title,
            summary: cmd.summary,
            body: cmd.body,
            isPinned: cmd.isPinned,
            publishAt: cmd.publishAt,
            expireAt: cmd.expireAt,
          });
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('portal_announcements', cmd.announcementId, locked.version, fields.setSql, fields.params);
          } catch (err) {
            mapWriteError(err, '公告数据重复或不合法');
          }
          await tx.audit({
            action: 'portal.announcements.update',
            entity: PORTAL_ENTITIES.ANNOUNCEMENT,
            entityId: cmd.announcementId,
            entityVersion: newVersion,
            summary: '编辑门户公告',
            detail: { status: locked.status, audience: cmd.audience, category: cmd.category, title: cmd.title },
          });
          await tx.outbox({
            eventType: 'portal.announcement.updated',
            entity: PORTAL_ENTITIES.ANNOUNCEMENT,
            entityId: cmd.announcementId,
            entityVersion: newVersion,
            payload: { status: locked.status, audience: cmd.audience, category: cmd.category, isPinned: cmd.isPinned },
          });
          return { id: cmd.announcementId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async publishAnnouncement(principal: RequestPrincipal, id: string, expectedVersion: number, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), announcementId: id, expectedVersion },
      {
        name: PORTAL_COMMANDS.ANNOUNCEMENT_PUBLISH,
        async execute(tx, cmd) {
          const locked = await tx.lockById<readRepo.AnnouncementRow>('portal_announcements', cmd.announcementId);
          if (!locked) throw portalNotFound('公告不存在');
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status !== 'draft') throw invalidTransition('仅草稿状态可发布');
          const fields = repo.publishAnnouncementFieldsSet(new Date().toISOString());
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('portal_announcements', cmd.announcementId, locked.version, fields.setSql, fields.params);
          } catch (err) {
            mapWriteError(err, '公告数据不满足约束条件');
          }
          await tx.audit({
            action: 'portal.announcements.publish',
            entity: PORTAL_ENTITIES.ANNOUNCEMENT,
            entityId: cmd.announcementId,
            entityVersion: newVersion,
            summary: '发布门户公告',
            detail: { fromStatus: locked.status, toStatus: 'published', audience: locked.audience },
          });
          await tx.outbox({
            eventType: 'portal.announcement.published',
            entity: PORTAL_ENTITIES.ANNOUNCEMENT,
            entityId: cmd.announcementId,
            entityVersion: newVersion,
            payload: { fromStatus: locked.status, toStatus: 'published', audience: locked.audience, category: locked.category },
          });
          return { id: cmd.announcementId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async archiveAnnouncement(principal: RequestPrincipal, id: string, expectedVersion: number, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), announcementId: id, expectedVersion },
      {
        name: PORTAL_COMMANDS.ANNOUNCEMENT_ARCHIVE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<readRepo.AnnouncementRow>('portal_announcements', cmd.announcementId);
          if (!locked) throw portalNotFound('公告不存在');
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status !== 'published') throw invalidTransition('仅已发布公告可归档');
          const fields = repo.statusFieldsSet('archived');
          const newVersion = await tx.updateWithVersion('portal_announcements', cmd.announcementId, locked.version, fields.setSql, fields.params);
          await tx.audit({
            action: 'portal.announcements.archive',
            entity: PORTAL_ENTITIES.ANNOUNCEMENT,
            entityId: cmd.announcementId,
            entityVersion: newVersion,
            summary: '归档门户公告',
            detail: { fromStatus: locked.status, toStatus: 'archived' },
          });
          await tx.outbox({
            eventType: 'portal.announcement.archived',
            entity: PORTAL_ENTITIES.ANNOUNCEMENT,
            entityId: cmd.announcementId,
            entityVersion: newVersion,
            payload: { fromStatus: locked.status, toStatus: 'archived' },
          });
          return { id: cmd.announcementId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async createContact(principal: RequestPrincipal, body: CreateContactBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), name: body.name, department: body.department, phone: body.phone, email: body.email, serviceHours: body.serviceHours, sortOrder: body.sortOrder },
      {
        name: PORTAL_COMMANDS.CONTACT_CREATE,
        async execute(tx, cmd) {
          const id = newPortalId(PORTAL_ID_PREFIX.CONTACT);
          try {
            await repo.insertContact(tx.client, {
              id,
              name: cmd.name,
              department: cmd.department,
              phone: cmd.phone,
              email: cmd.email,
              serviceHours: cmd.serviceHours,
              sortOrder: cmd.sortOrder,
              createdBy: principal.userId,
            });
          } catch (err) {
            mapWriteError(err, '联系渠道数据重复或不合法');
          }
          await tx.audit({
            action: 'portal.contacts.create',
            entity: PORTAL_ENTITIES.CONTACT,
            entityId: id,
            entityVersion: 1,
            summary: '新建公开联系渠道',
            detail: { name: cmd.name, department: cmd.department },
          });
          await tx.outbox({
            eventType: 'portal.contact.created',
            entity: PORTAL_ENTITIES.CONTACT,
            entityId: id,
            entityVersion: 1,
            payload: { name: cmd.name, department: cmd.department },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
