import { Body, Controller, Get, Headers, HttpCode, Module, Param, Post, Put, Query, Req, Res, StreamableFile } from '@nestjs/common';
import { uploadRequestSchema, type UploadRequest } from '@campaign/shared';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { CONFIG } from '../../core/config';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { createStorageProvider, STORAGE_PROVIDER } from '../../integrations/storage';
import { Public } from '../auth/access.guard';
import { FilesRepository } from './files.repository';
import { FilesService } from './files.service';

const uuid = new ZodBody(z.uuid());
const access = new ZodBody(z.object({ expires: z.string().max(20), signature: z.string().max(100) }));

@Controller('files')
class FilesController {
  constructor(private readonly files: FilesService) {}

  @Post('upload-url')
  request(@Body(new ZodBody(uploadRequestSchema)) input: UploadRequest, @Req() request: AuthenticatedRequest) {
    return this.files.requestUpload(input, request.session.user);
  }

  @Public()
  @Put(':id/upload')
  @HttpCode(200)
  upload(
    @Param('id', uuid) id: string, @Query(access) query: { expires: string; signature: string },
    @Headers('content-type') mime: string | undefined, @Req() request: Request,
  ) {
    return this.files.receive(id, query.expires, query.signature, mime, request);
  }

  @Post(':id/complete')
  @HttpCode(200)
  complete(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.files.complete(id, request.session.user.id);
  }

  @Get(':id/url')
  url(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.files.getUrl(id, request.session.user.id);
  }

  @Public()
  @Get(':id/download')
  async download(
    @Param('id', uuid) id: string, @Query(access) query: { expires: string; signature: string },
    @Headers('range') range: string | undefined, @Res({ passthrough: true }) response: Response,
  ) {
    const file = await this.files.read(id, query.expires, query.signature, range);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Accept-Ranges', 'bytes');
    response.setHeader('Cache-Control', 'private, max-age=900');
    if (file.mime === 'application/pdf') response.setHeader('Content-Disposition', 'attachment');
    if (file.range) {
      response.status(206);
      response.setHeader('Content-Range', `bytes ${file.range.start}-${file.range.end}/${file.size}`);
      return new StreamableFile(file.stream, { type: file.mime, length: file.range.end - file.range.start + 1 });
    }
    return new StreamableFile(file.stream, { type: file.mime, length: file.size });
  }
}

@Module({
  controllers: [FilesController],
  providers: [
    FilesRepository, FilesService,
    { provide: STORAGE_PROVIDER, useFactory: createStorageProvider, inject: [CONFIG] },
  ],
  exports: [FilesService],
})
export class FilesModule {}
