import { Body, Controller, Get, HttpCode, Module, Param, Post, Req } from '@nestjs/common';
import { reasonSchema, verificationItemSchema, verificationTypeSchema, versionSchema } from '@campaign/shared';
import { z } from 'zod';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { Roles } from '../auth/access.guard';
import { BrandsModule } from '../brands/brands.module';
import { BrandsService } from '../brands/brands.service';
import { CreatorsModule } from '../creators/creators.module';
import { CreatorsService } from '../creators/creators.service';

const kind = new ZodBody(verificationTypeSchema);
const uuid = new ZodBody(z.uuid());
const version = new ZodBody(versionSchema);
const reject = new ZodBody(versionSchema.extend({ reason: reasonSchema }));
const decision = new ZodBody(z.enum(['approve', 'reject']));

@Roles('ops', 'admin')
@Controller('admin/verifications')
class VerificationController {
  constructor(private readonly brands: BrandsService, private readonly creators: CreatorsService) {}

  @Get()
  async list() {
    const [brands, creators] = await Promise.all([this.brands.pending(), this.creators.pending()]);
    return z.array(verificationItemSchema).parse([...brands, ...creators]);
  }

  @Get(':id/files/:fileId')
  evidence(@Param('id', uuid) id: string, @Param('fileId', uuid) fileId: string) {
    return this.brands.evidence(id, fileId);
  }

  @Post(':id/:action')
  @HttpCode(200)
  decide(
    @Param('id', uuid) id: string, @Param('action', decision) action: 'approve' | 'reject',
    @Body() rawBody: unknown, @Req() request: AuthenticatedRequest,
  ) {
    const body = new ZodBody(z.object({ type: verificationTypeSchema }).passthrough()).transform(rawBody);
    const service = kind.transform(body.type) === 'brand' ? this.brands : this.creators;
    const actorId = request.session.user.id;
    if (action === 'approve') return service.decide(id, version.transform(body).version, 'approved', actorId);
    const input = reject.transform(body);
    return service.decide(id, input.version, 'rejected', actorId, input.reason);
  }
}

@Module({ imports: [BrandsModule, CreatorsModule], controllers: [VerificationController] })
export class VerificationModule {}
