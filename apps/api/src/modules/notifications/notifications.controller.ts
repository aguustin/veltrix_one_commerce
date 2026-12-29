import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import {
  ErrorCode,
  MarkNotificationsSchema,
  NotificationQuerySchema,
  type MarkNotifications,
  type NotificationDto,
  type NotificationPage,
} from '@commerce/contracts';
import { z } from 'zod';
import { AnyMember } from '../../core/auth/access.decorators';
import { requestContext } from '../../core/context/request-context';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { ZodPipe } from '../../core/validation/zod.pipe';

const PAGE = 30;

/** Avisos del propio usuario: cada miembro sólo ve los suyos. */
@Controller('notifications')
@AnyMember()
export class NotificationsController {
  constructor(private readonly tenantDb: TenantDb) {}

  private member(): string {
    const id = requestContext.require().memberId;
    if (!id) throw new AppError(ErrorCode.unauthenticated);
    return id;
  }

  @Get()
  list(
    @Query(new ZodPipe(NotificationQuerySchema))
    query: z.infer<typeof NotificationQuerySchema>,
  ): Promise<NotificationPage> {
    const memberId = this.member();
    return this.tenantDb.run(async (tx) => {
      let before: { createdAt: Date; id: string } | null = null;
      if (query.cursor) {
        before = await tx.notification.findFirst({
          where: { id: query.cursor, memberId },
          select: { createdAt: true, id: true },
        });
        if (!before) throw new AppError(ErrorCode.invalidCursor);
      }
      const rows = await tx.notification.findMany({
        where: {
          AND: [
            { memberId },
            query.unread ? { readAt: null } : {},
            before
              ? {
                  OR: [
                    { createdAt: { lt: before.createdAt } },
                    { createdAt: before.createdAt, id: { lt: before.id } },
                  ],
                }
              : {},
          ],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: PAGE + 1,
      });
      const unread = await tx.notification.count({ where: { memberId, readAt: null } });
      const page = rows.slice(0, PAGE);
      return {
        items: page.map((n): NotificationDto => ({
          id: n.id,
          type: n.type as NotificationDto['type'],
          params: (n.params ?? {}) as NotificationDto['params'],
          href: n.href,
          readAt: n.readAt?.toISOString() ?? null,
          createdAt: n.createdAt.toISOString(),
        })),
        unread,
        nextCursor: rows.length > PAGE ? (page.at(-1)?.id ?? null) : null,
      };
    });
  }

  @Get('unread')
  unread(): Promise<{ unread: number }> {
    const memberId = this.member();
    return this.tenantDb.run(async (tx) => ({
      unread: await tx.notification.count({ where: { memberId, readAt: null } }),
    }));
  }

  @Post('read')
  @HttpCode(204)
  async markRead(
    @Body(new ZodPipe(MarkNotificationsSchema)) body: MarkNotifications,
  ): Promise<void> {
    const memberId = this.member();
    await this.tenantDb.run((tx) =>
      tx.notification.updateMany({
        where: {
          memberId,
          readAt: null,
          ...(body.all ? {} : { id: { in: body.ids ?? [] } }),
        },
        data: { readAt: new Date() },
      }),
    );
  }
}
