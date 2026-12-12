import { Body, Controller, Get, Injectable, Module, Param, Post, Req } from '@nestjs/common';
import { chatInputSchema, chatMessageSchema, chatThreadSchema, type SessionUser } from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { Database } from '../../core/database';
import { notFound, ruleViolation } from '../../core/domain-error';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { Roles } from '../auth/access.guard';
import { BrandsModule } from '../brands/brands.module';
import { BrandsService } from '../brands/brands.service';

const uuid = new ZodBody(z.uuid());
const input = new ZodBody(chatInputSchema);

/** Chat opens once a creator has taken the job and closes the thread when the job is dropped. */
const open = ['accepted', 'drafting', 'in_review', 'changes_requested', 'ready_to_post', 'posted', 'approved', 'paid', 'overdue', 'disputed'] as const;
const openSet = new Set<string>(open);

const taskInclude = {
  workPackage: { include: { campaign: { select: { name: true, brandId: true, brand: { select: { name: true } } } } } },
  creator: { select: { userId: true, user: { select: { name: true } } } },
  messages: { orderBy: { createdAt: 'desc' }, take: 1 },
} satisfies Prisma.TaskInclude;

@Injectable()
class ChatService {
  constructor(private readonly database: Database, private readonly brands: BrandsService) {}

  async threads(user: SessionUser) {
    const where: Prisma.TaskWhereInput = { status: { in: [...open] } };
    if (user.role === 'creator') where.creator = { userId: user.id };
    else where.workPackage = { campaign: { brandId: (await this.brands.requireMembership(user.id)).brandId } };
    const rows = await this.database.task.findMany({ where, include: taskInclude, orderBy: { updatedAt: 'desc' }, take: 200 });
    const unread = await this.unreadByTask(user.id, rows.map((task) => task.id));
    const threads = rows.map((task) => {
      const last = task.messages[0];
      return chatThreadSchema.parse({
        taskId: task.id,
        campaignName: task.workPackage.campaign.name,
        counterpart: user.role === 'creator' ? task.workPackage.campaign.brand.name : task.creator.user.name,
        status: task.status,
        canSend: openSet.has(task.status),
        unread: unread.get(task.id) ?? 0,
        lastMessage: last ? { body: last.body, createdAt: last.createdAt.toISOString(), mine: last.authorId === user.id } : null,
        updatedAt: (last?.createdAt ?? task.updatedAt).toISOString(),
      });
    });
    return threads.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async unreadCount(user: SessionUser) {
    const ids = (await this.threads(user)).map((thread) => thread.taskId);
    const counts = await this.unreadByTask(user.id, ids);
    return { count: [...counts.values()].reduce((sum, value) => sum + value, 0) };
  }

  private async unreadByTask(userId: string, taskIds: string[]) {
    if (!taskIds.length) return new Map<string, number>();
    const [reads, incoming] = await Promise.all([
      this.database.taskMessageRead.findMany({ where: { userId, taskId: { in: taskIds } } }),
      this.database.taskMessage.findMany({ where: { taskId: { in: taskIds }, authorId: { not: userId } }, select: { taskId: true, createdAt: true }, take: 5000 }),
    ]);
    const seen = new Map(reads.map((row) => [row.taskId, row.readAt.getTime()]));
    const counts = new Map<string, number>();
    for (const row of incoming) if (row.createdAt.getTime() > (seen.get(row.taskId) ?? 0)) counts.set(row.taskId, (counts.get(row.taskId) ?? 0) + 1);
    return counts;
  }

  async messages(taskId: string, user: SessionUser) {
    await this.authorize(taskId, user);
    await this.database.taskMessageRead.upsert({
      where: { taskId_userId: { taskId, userId: user.id } }, create: { taskId, userId: user.id, readAt: new Date() }, update: { readAt: new Date() },
    });
    const rows = await this.database.taskMessage.findMany({ where: { taskId }, orderBy: { createdAt: 'asc' }, take: 500 });
    const names = new Map((await this.database.user.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.authorId))] } }, select: { id: true, name: true } }))
      .map((row) => [row.id, row.name]));
    return rows.map((row) => chatMessageSchema.parse({
      id: row.id, body: row.body, createdAt: row.createdAt.toISOString(), mine: row.authorId === user.id, author: names.get(row.authorId) ?? '',
    }));
  }

  async send(taskId: string, body: string, user: SessionUser) {
    const task = await this.authorize(taskId, user);
    if (!openSet.has(task.status)) throw ruleViolation('CHAT_CLOSED', 'Công việc này chưa mở hoặc đã đóng trao đổi.');
    const row = await this.database.taskMessage.create({ data: { taskId, authorId: user.id, body } });
    return chatMessageSchema.parse({ id: row.id, body: row.body, createdAt: row.createdAt.toISOString(), mine: true, author: user.name });
  }

  /** Only the creator who owns the task and members of the owning brand may read or write. */
  private async authorize(taskId: string, user: SessionUser) {
    const task = await this.database.task.findUnique({ where: { id: taskId }, include: taskInclude });
    if (!task) throw notFound();
    if (user.role === 'creator') {
      if (task.creator.userId !== user.id) throw notFound();
    } else if ((await this.brands.requireMembership(user.id)).brandId !== task.workPackage.campaign.brandId) throw notFound();
    return task;
  }
}

@Controller()
class ChatController {
  constructor(private readonly chat: ChatService) {}

  @Roles('creator', 'brand_owner', 'brand_member')
  @Get('chat/threads')
  threads(@Req() request: AuthenticatedRequest) {
    return this.chat.threads(request.session.user);
  }

  @Roles('creator', 'brand_owner', 'brand_member')
  @Get('chat/unread')
  unread(@Req() request: AuthenticatedRequest) {
    return this.chat.unreadCount(request.session.user);
  }

  @Roles('creator', 'brand_owner', 'brand_member')
  @Get('chat/tasks/:id/messages')
  messages(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.chat.messages(id, request.session.user);
  }

  @Roles('creator', 'brand_owner', 'brand_member')
  @Post('chat/tasks/:id/messages')
  send(@Param('id', uuid) id: string, @Body(input) body: { body: string }, @Req() request: AuthenticatedRequest) {
    return this.chat.send(id, body.body, request.session.user);
  }
}

@Module({ imports: [BrandsModule], controllers: [ChatController], providers: [ChatService] })
export class ChatModule {}
