import { Body, Controller, Delete, Get, HttpCode, Injectable, Module, Param, Post, Put, Req } from '@nestjs/common';
import { occasionInputSchema, occasionSchema, occasionsSchema, type OccasionInput } from '@campaign/shared';
import { Prisma, type Occasion } from '@prisma/client';
import { z } from 'zod';
import { Database } from '../../core/database';
import { conflict, notFound, ruleViolation } from '../../core/domain-error';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { AuditModule } from '../audit/audit.module';
import { AuditService } from '../audit/audit.service';
import { Roles } from '../auth/access.guard';
import { SettingsModule } from '../settings/settings.module';
import { SettingsService } from '../settings/settings.service';
import { dayOf } from './open-occasions';

const view = ({ id, name, year, startsOn, endsOn, leadDays, industries, note, source }: Occasion) =>
  occasionSchema.parse({ id, name, year, startsOn: dayOf(startsOn), endsOn: dayOf(endsOn), leadDays, industries, note, source });

/** The calendar of occasions and seasons every brand shares (design 8). Staff enter it; ideas and week plans read it. */
@Injectable()
export class OccasionsService {
  constructor(private readonly database: Database, private readonly settings: SettingsService, private readonly audit: AuditService) {}

  async list() {
    const rows = await this.database.occasion.findMany({ orderBy: [{ startsOn: 'asc' }, { name: 'asc' }, { id: 'asc' }] });
    return occasionsSchema.parse({ data: rows.map(view) });
  }

  create(input: OccasionInput, actorId: string) {
    return this.write(async (tx) => {
      const row = await tx.occasion.create({ data: await this.data(tx, input) });
      await this.audit.record(tx, { entity: 'occasion', entityId: row.id, to: 'created', actorId, reason: row.name });
      return view(row);
    });
  }

  update(id: string, input: OccasionInput, actorId: string) {
    return this.write(async (tx) => {
      const current = await tx.occasion.findUnique({ where: { id } });
      if (!current) throw notFound('Dịp này không còn nữa.');
      const row = await tx.occasion.update({ where: { id }, data: await this.data(tx, input, current.industries) });
      await this.audit.record(tx, { entity: 'occasion', entityId: id, to: 'updated', actorId, reason: row.name });
      return view(row);
    });
  }

  remove(id: string, actorId: string) {
    return this.write(async (tx) => {
      const row = await tx.occasion.findUnique({ where: { id } });
      if (!row) throw notFound('Dịp này không còn nữa.');
      await tx.occasion.delete({ where: { id } });
      await this.audit.record(tx, { entity: 'occasion', entityId: id, to: 'deleted', actorId, reason: row.name });
    });
  }

  /** `kept`: codes the row already has, which may stay after they leave the settings. */
  private async data(tx: Prisma.TransactionClient, input: OccasionInput, kept: string[] = []) {
    const { meta } = await this.settings.get(tx);
    const known = new Set([...meta.industries.map((row) => row.id), ...kept]);
    if (input.industries.some((code) => !known.has(code))) throw ruleViolation('UNKNOWN_INDUSTRY', 'Chọn lại ngành.');
    return { ...input, year: Number(input.startsOn.slice(0, 4)), startsOn: new Date(`${input.startsOn}T00:00:00Z`), endsOn: new Date(`${input.endsOn}T00:00:00Z`) };
  }

  private async write<T>(work: (tx: Prisma.TransactionClient) => Promise<T>) {
    try {
      return await this.database.$transaction(work);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2002') throw conflict('Năm đó đã có dịp cùng tên.');
        if (error.code === 'P2025') throw notFound('Dịp này không còn nữa.');
      }
      throw error;
    }
  }
}

const uuid = new ZodBody(z.uuid());

@Roles('ops', 'admin')
@Controller('admin/occasions')
class OccasionsController {
  constructor(private readonly occasions: OccasionsService) {}

  @Get()
  list() {
    return this.occasions.list();
  }

  @Post()
  create(@Body(new ZodBody(occasionInputSchema)) body: OccasionInput, @Req() request: AuthenticatedRequest) {
    return this.occasions.create(body, request.session.user.id);
  }

  @Put(':id')
  update(@Param('id', uuid) id: string, @Body(new ZodBody(occasionInputSchema)) body: OccasionInput, @Req() request: AuthenticatedRequest) {
    return this.occasions.update(id, body, request.session.user.id);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.occasions.remove(id, request.session.user.id);
  }
}

@Module({ imports: [AuditModule, SettingsModule], controllers: [OccasionsController], providers: [OccasionsService] })
export class OccasionsModule {}
