import { Inject, Injectable } from '@nestjs/common';
import { fileResponseSchema, uploadResponseSchema, type SessionUser, type UploadRequest } from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Readable } from 'node:stream';
import { CONFIG, type Config } from '../../core/config';
import { notFound, ruleViolation } from '../../core/domain-error';
import { STORAGE_PROVIDER, type StorageProvider } from '../../integrations/storage';
import { FilesRepository } from './files.repository';

type FileOperation = 'upload' | 'download';
const scopes: Record<UploadRequest['purpose'], SessionUser['role'][]> = {
  brand_verification: ['brand_owner', 'brand_member'],
  creator_verification: ['creator'],
  brief: ['brand_owner', 'brand_member', 'admin'],
  draft: ['creator'],
  metrics: ['creator'],
  dispute: ['creator', 'brand_owner', 'brand_member', 'ops', 'admin'],
  chat: ['brand_owner', 'brand_member', 'ops', 'admin'],
};

@Injectable()
export class FilesService {
  constructor(
    private readonly repository: FilesRepository,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
  ) {}

  async requestUpload(input: UploadRequest, user: SessionUser) {
    if (!scopes[input.purpose].includes(user.role)) throw notFound();
    this.ensureUploadPolicy(input);
    const file = await this.repository.create({ ...input, ownerId: user.id, storageKey: randomUUID() });
    return this.signedUrl(file.id, 'upload');
  }

  async receive(id: string, expires: string, signature: string, mime: string | undefined, stream: Readable) {
    this.assertSignature(id, 'upload', expires, signature);
    const file = await this.repository.get(id);
    if (!file || file.status !== 'pending') throw notFound('Không tìm thấy lượt tải lên.');
    if (mime !== file.mime) throw ruleViolation('INVALID_FILE_TYPE', 'Loại tệp không khớp với thông tin đã đăng ký.');
    await this.storage.write(file.storageKey, stream, { size: file.size, mime: file.mime });
    return { success: true as const };
  }

  async complete(id: string, ownerId: string) {
    const file = await this.repository.get(id, ownerId);
    if (!file) throw notFound('Không tìm thấy tệp.');
    if (file.status === 'ready') return fileResponseSchema.parse(file);
    if (!await this.storage.exists(file.storageKey, file.size)) {
      throw ruleViolation('FILE_NOT_UPLOADED', 'Hãy tải tệp lên trước khi xác nhận.');
    }
    const saved = await this.repository.complete(id, ownerId);
    if (!saved) throw notFound('Không tìm thấy tệp.');
    return fileResponseSchema.parse(saved);
  }

  async requireOwnedReady(id: string, ownerId: string, purpose?: UploadRequest['purpose'], tx?: Prisma.TransactionClient) {
    const file = await this.repository.get(id, ownerId, tx);
    if (!file || file.status !== 'ready' || (purpose && file.purpose !== purpose)) {
      throw notFound('Không tìm thấy tệp đã tải lên phù hợp.');
    }
    return file;
  }

  /** The bytes of a file its owner uploaded, for the server to read; `maxBytes` guards memory. */
  async readOwned(id: string, ownerId: string, purpose: UploadRequest['purpose']) {
    const file = await this.requireOwnedReady(id, ownerId, purpose);
    if (!await this.storage.exists(file.storageKey, file.size)) throw notFound('Không tìm thấy tệp đã tải lên phù hợp.');
    const chunks: Buffer[] = [];
    for await (const chunk of this.storage.read(file.storageKey)) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return { mime: file.mime, size: file.size, data: Buffer.concat(chunks) };
  }

  async getUrl(id: string, ownerId: string) {
    await this.requireOwnedReady(id, ownerId);
    return this.signedUrl(id, 'download');
  }

  async getLinkedUrl(id: string, purpose: UploadRequest['purpose']) {
    const file = await this.repository.get(id);
    if (!file || file.status !== 'ready' || file.purpose !== purpose) throw notFound('Không tìm thấy tệp.');
    return { ...this.signedUrl(id, 'download'), mime: file.mime };
  }

  async read(id: string, expires: string, signature: string, rangeHeader?: string) {
    this.assertSignature(id, 'download', expires, signature);
    const file = await this.repository.get(id);
    if (!file || file.status !== 'ready' || !await this.storage.exists(file.storageKey, file.size)) throw notFound();
    // Videos are played in the page: answer `Range: bytes=a-b` so the player can seek.
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader ?? '');
    if (match && (match[1] || match[2])) {
      const start = match[1] ? Number(match[1]) : Math.max(0, file.size - Number(match[2]));
      const end = match[1] && match[2] ? Math.min(Number(match[2]), file.size - 1) : file.size - 1;
      if (start <= end && start < file.size) {
        return { stream: this.storage.read(file.storageKey, { start, end }), mime: file.mime, size: file.size, range: { start, end } };
      }
    }
    return { stream: this.storage.read(file.storageKey), mime: file.mime, size: file.size, range: null };
  }

  /**
   * A signed link for showing a brand's media in the page. The expiry is rounded to a ten-minute step so the
   * link stays the same across polls and the browser can cache the file instead of fetching it again.
   */
  mediaUrl(id: string) {
    const step = 10 * 60_000;
    const expiresAt = Math.ceil((Date.now() + this.config.STORAGE_URL_TTL_MINUTES * 60_000) / step) * step + step;
    const url = new URL(`/api/v1/files/${id}/download`, this.config.API_ORIGIN);
    url.searchParams.set('expires', String(expiresAt));
    url.searchParams.set('signature', this.sign(id, 'download', String(expiresAt)));
    return url.toString();
  }

  async cleanup() {
    const cutoff = new Date(Date.now() - Math.max(
      this.config.STORAGE_PENDING_TTL_HOURS * 60, this.config.STORAGE_URL_TTL_MINUTES + 60,
    ) * 60_000);
    for (const file of await this.repository.expired(cutoff)) {
      if ((await this.repository.removePending(file.id)).count) await this.storage.remove(file.storageKey);
    }
  }

  private ensureUploadPolicy({ purpose, mime, size }: UploadRequest) {
    const image = mime.startsWith('image/');
    const chatOnly = mime === 'image/heic' || mime === 'image/heif' || mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const video = mime.startsWith('video/');
    const document = mime === 'application/pdf';
    const allowed = chatOnly ? purpose === 'chat' : image || (video && purpose === 'draft') || (document && ['brand_verification', 'creator_verification', 'chat'].includes(purpose));
    if (!allowed) throw ruleViolation('INVALID_FILE_TYPE', 'Định dạng tệp này không dùng được ở bước hiện tại.');
    const maxMb = purpose === 'chat' ? 10 : image ? this.config.STORAGE_IMAGE_MAX_MB : video ? this.config.STORAGE_VIDEO_MAX_MB : this.config.STORAGE_DOCUMENT_MAX_MB;
    if (size > maxMb * 1024 * 1024) throw ruleViolation('FILE_TOO_LARGE', `Tệp phải nhỏ hơn hoặc bằng ${maxMb} MB.`);
  }

  private signedUrl(id: string, op: FileOperation) {
    const expiresAt = Date.now() + this.config.STORAGE_URL_TTL_MINUTES * 60_000;
    const url = new URL(`/api/v1/files/${id}/${op}`, this.config.API_ORIGIN);
    url.searchParams.set('expires', String(expiresAt));
    url.searchParams.set('signature', this.sign(id, op, String(expiresAt)));
    return uploadResponseSchema.parse({ id, url: url.toString(), expiresAt: new Date(expiresAt).toISOString() });
  }

  private assertSignature(id: string, op: FileOperation, expires: string, signature: string) {
    if (!/^\d{13}$/.test(expires) || Number(expires) <= Date.now() || !/^[a-f0-9]{64}$/.test(signature)) throw notFound();
    const correct = this.sign(id, op, expires);
    if (!timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(correct, 'hex'))) throw notFound();
  }

  private sign(id: string, op: FileOperation, expires: string) {
    return createHmac('sha256', this.config.SESSION_SECRET).update(`file:${op}:${id}:${expires}`).digest('hex');
  }
}
