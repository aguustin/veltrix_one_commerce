import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { NotificationType, PermissionKey } from '@commerce/contracts';
import { messages, resolveLocale, translate } from '@commerce/i18n';
import { newId, type Clock } from '@commerce/shared';
import type { Prisma } from '@commerce/db';
import type { Job } from 'bullmq';
import { CLOCK } from '../../core/clock/clock';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, onCommit, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { MAIL, type MailProvider } from '../../core/mail/mail';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueService } from '../../core/queue/queue.service';
import { jobId, QueueName } from '../../core/queue/queues';
import { AccessService } from '../access/access.service';
import type { RecordAccess } from '../access/evaluate';

export type NotificationParams = Record<string, string | number | null>;

export interface NotifyInput {
  type: NotificationType;
  memberIds: string[];
  params?: NotificationParams;
  href?: string | null;
  /** Mismo aviso, mismo destinatario: no se repite. */
  dedupeKey: string;
}

const EMAIL_JOB = 'notifications.email';
/** Tope de destinatarios por aviso: evita que un evento masivo genere miles de filas. */
const MAX_RECIPIENTS = 200;

/**
 * Notificaciones internas (03 §12). Se crean dentro de la transacción del evento que las origina;
 * el correo es opcional (preferencia del usuario), se envía después del commit por cola y nunca
 * bloquea ni revierte la operación. Es la implementación local: si la plataforma ofrece un centro
 * de notificaciones (DP08), sólo cambia el envío.
 */
@Injectable()
export class Notifier implements OnModuleInit {
  private readonly logger = new Logger(Notifier.name);

  constructor(
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
    @Inject(MAIL) private readonly mail: MailProvider,
    private readonly access: AccessService,
    private readonly tenantDb: TenantDb,
    private readonly queues: QueueService,
    private readonly jobs: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.jobs.register(QueueName.email, EMAIL_JOB, (job: Job) => {
      const { organizationId, notificationId } = job.data as {
        organizationId: string;
        notificationId: string;
      };
      return requestContext.run(
        { requestId: `job:${job.id}`, actorType: 'system', organizationId },
        () => this.email(organizationId, notificationId),
      );
    });
  }

  /** Miembros activos que tienen el permiso (y, si se indica, alcance sobre el registro). */
  async recipients(
    tx: Tx,
    permission: PermissionKey,
    record: RecordAccess | null = null,
  ): Promise<string[]> {
    const members = await tx.member.findMany({
      where: { status: 'active', roleId: { not: null } },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: 1000,
    });
    const out: string[] = [];
    for (const m of members) {
      const ctx = await this.access.load(tx, m.id);
      const ok = record
        ? this.access.allows(ctx, permission, record)
        : this.access.has(ctx, permission);
      if (ok) out.push(m.id);
      if (out.length >= MAX_RECIPIENTS) break;
    }
    return out;
  }

  async notifyPermission(
    tx: Tx,
    permission: PermissionKey,
    record: RecordAccess | null,
    input: Omit<NotifyInput, 'memberIds'>,
  ): Promise<number> {
    return this.notify(tx, { ...input, memberIds: await this.recipients(tx, permission, record) });
  }

  async notify(tx: Tx, input: NotifyInput): Promise<number> {
    const ids = [...new Set(input.memberIds)].slice(0, MAX_RECIPIENTS);
    if (ids.length === 0) return 0;
    const organizationId = currentOrganizationId();
    const rows = ids.map((memberId) => ({
      id: newId(),
      organizationId,
      memberId,
      type: input.type,
      params: (input.params ?? {}) as Prisma.InputJsonObject,
      href: input.href ?? null,
      dedupeKey: input.dedupeKey.slice(0, 200),
      createdAt: this.clock.now(),
    }));
    const created = await tx.notification.createManyAndReturn({
      data: rows,
      skipDuplicates: true,
      select: { id: true, memberId: true },
    });
    if (created.length === 0) return 0;
    const byEmail = await tx.userPreference.findMany({
      where: { memberId: { in: created.map((c) => c.memberId) }, notifyByEmail: true },
      select: { memberId: true },
    });
    const wanted = new Set(byEmail.map((p) => p.memberId));
    const toEmail = created.filter((c) => wanted.has(c.memberId)).map((c) => c.id);
    if (toEmail.length) {
      onCommit(() => {
        void this.queues
          .get(QueueName.email)
          .addBulk(
            toEmail.map((notificationId) => ({
              name: EMAIL_JOB,
              data: { organizationId, notificationId },
              opts: { jobId: jobId('notification', notificationId) },
            })),
          )
          .catch((err: unknown) =>
            this.logger.warn({ err }, 'No se pudieron encolar correos de notificaciones'),
          );
      });
    }
    return created.length;
  }

  /** Envía el correo de un aviso. Idempotente: si ya se envió, no repite. */
  private async email(organizationId: string, notificationId: string): Promise<{ sent: boolean }> {
    const loaded = await this.tenantDb.run(
      async (tx) => {
        const n = await tx.notification.findFirst({ where: { id: notificationId } });
        if (!n || n.emailedAt) return null;
        const member = await tx.member.findFirst({
          where: { id: n.memberId, status: 'active' },
          select: { email: true, displayName: true, locale: true },
        });
        if (!member) return null;
        const [prefs, settings] = await Promise.all([
          tx.userPreference.findFirst({ where: { memberId: n.memberId } }),
          tx.orgSettings.findFirst({ select: { defaultLocale: true } }),
        ]);
        if (!prefs?.notifyByEmail) return null;
        return {
          n,
          member,
          locale: resolveLocale(prefs.locale, member.locale, settings?.defaultLocale),
        };
      },
      { organizationId },
    );
    if (!loaded) return { sent: false };
    const { n, member, locale } = loaded;
    const m = messages[locale].notifications;
    if (!(n.type in m.types)) return { sent: false };
    const params = (n.params ?? {}) as NotificationParams;
    const title = translate(locale, `notifications.types.${n.type}.title`, params);
    const body = translate(locale, `notifications.types.${n.type}.body`, params);
    const link = n.href ? new URL(n.href, this.env.WEB_BASE_URL).toString() : null;
    const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    await this.mail.send({
      id: `notification-${n.id}`,
      to: member.email,
      subject: title,
      text: [body, link ? `\n${m.email.open}: ${link}` : '', `\n\n${m.email.footer}`].join(''),
      html: [
        `<p>${esc(body)}</p>`,
        link ? `<p><a href="${esc(link)}">${esc(m.email.open)}</a></p>` : '',
        `<p style="color:#666;font-size:12px">${esc(m.email.footer)}</p>`,
      ].join(''),
    });
    await this.tenantDb.run(
      (tx) =>
        tx.notification.update({ where: { id: n.id }, data: { emailedAt: this.clock.now() } }),
      { organizationId },
    );
    return { sent: true };
  }
}
