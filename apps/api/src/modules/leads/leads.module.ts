import { Body, Controller, Get, Inject, Injectable, Module, Post, Req } from '@nestjs/common';
import { leadInputSchema, leadResponseSchema, type LeadInput } from '@campaign/shared';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { ApiError, ZodBody, type ApiRequest } from '../../core/http';
import { Public, Roles } from '../auth/access.guard';

@Injectable()
class LeadsRepository {
  constructor(private readonly database: Database) {}

  create(input: LeadInput) {
    return this.database.lead.create({ data: input });
  }

  list() {
    return this.database.lead.findMany({ orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 100 });
  }
}

@Injectable()
class LeadsService {
  private readonly requests = new Map<string, { count: number; expiresAt: number }>();

  constructor(private readonly repository: LeadsRepository, @Inject(CONFIG) private readonly config: Config) {}

  async create(input: LeadInput, ip: string) {
    const now = Date.now();
    for (const [key, window] of this.requests) if (window.expiresAt <= now) this.requests.delete(key);
    const entry = this.requests.get(ip) ?? { count: 0, expiresAt: now + 60_000 * this.config.LEAD_RATE_WINDOW_MINUTES };
    if (entry.count >= this.config.LEAD_RATE_MAX) throw new ApiError(429, 'LEAD_RATE_LIMIT', 'Bạn đã gửi quá nhiều yêu cầu.');
    this.requests.set(ip, { ...entry, count: entry.count + 1 });
    const { id } = await this.repository.create(input);
    return { id, success: true as const };
  }

  async list() {
    return (await this.repository.list()).map((row) => leadResponseSchema.parse({ ...row, createdAt: row.createdAt.toISOString() }));
  }
}

@Controller()
class LeadsController {
  constructor(private readonly leads: LeadsService) {}

  @Public()
  @Post('leads')
  create(@Body(new ZodBody(leadInputSchema)) input: LeadInput, @Req() request: ApiRequest) {
    return this.leads.create(input, request.ip ?? 'unknown');
  }

  @Roles('ops', 'finance', 'admin')
  @Get('admin/leads')
  list() {
    return this.leads.list();
  }
}

@Module({ controllers: [LeadsController], providers: [LeadsRepository, LeadsService] })
export class LeadsModule {}
