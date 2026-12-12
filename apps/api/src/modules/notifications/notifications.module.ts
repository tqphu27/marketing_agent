import { Controller, Get, HttpCode, Injectable, Module, Param, Post, Query, Req, type OnApplicationBootstrap } from '@nestjs/common';
import { paginationSchema } from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { Database } from '../../core/database';
import { notFound } from '../../core/domain-error';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { JobsService, queues } from '../jobs/jobs.service';

type Notice = { userId: string; type: string; payload: Prisma.InputJsonObject; key: string };

@Injectable()
class NotificationsRepository {
  constructor(private readonly database: Database) {}

  deliver(notice: Notice) {
    return this.database.notification.createMany({
      data: { userId: notice.userId, type: notice.type, payload: notice.payload, dedupeKey: notice.key },
      skipDuplicates: true,
    });
  }

  async list(userId: string, { page, pageSize }: z.infer<typeof paginationSchema>) {
    const where = { userId };
    const [data, total] = await this.database.$transaction([
      this.database.notification.findMany({
        where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize,
        select: { id: true, type: true, payload: true, readAt: true, createdAt: true },
      }),
      this.database.notification.count({ where }),
    ]);
    return { data, meta: { page, pageSize, total } };
  }

  mark(userId: string, id?: string) {
    return this.database.notification.updateMany({ where: { userId, id, readAt: null }, data: { readAt: new Date() } });
  }

  owns(userId: string, id: string) {
    return this.database.notification.findUnique({ where: { id, userId }, select: { id: true } });
  }
}

@Injectable()
class NotificationsService implements OnApplicationBootstrap {
  constructor(private readonly repository: NotificationsRepository, private readonly jobs: JobsService) {}

  async onApplicationBootstrap() {
    await this.jobs.listen(queues.notification, (data: Notice) => this.repository.deliver(data));
  }

  list(userId: string, query: z.infer<typeof paginationSchema>) {
    return this.repository.list(userId, query);
  }

  async read(userId: string, id?: string) {
    if (id && !await this.repository.owns(userId, id)) throw notFound();
    await this.repository.mark(userId, id);
    return { success: true as const };
  }
}

@Controller('notifications')
class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@Query(new ZodBody(paginationSchema)) query: z.infer<typeof paginationSchema>, @Req() request: AuthenticatedRequest) {
    return this.notifications.list(request.session.user.id, query);
  }

  @Post('read-all')
  @HttpCode(200)
  readAll(@Req() request: AuthenticatedRequest) {
    return this.notifications.read(request.session.user.id);
  }

  @Post(':id/read')
  @HttpCode(200)
  read(@Param('id', new ZodBody(z.uuid())) id: string, @Req() request: AuthenticatedRequest) {
    return this.notifications.read(request.session.user.id, id);
  }
}

@Module({ controllers: [NotificationsController], providers: [NotificationsRepository, NotificationsService] })
export class NotificationsModule {}
