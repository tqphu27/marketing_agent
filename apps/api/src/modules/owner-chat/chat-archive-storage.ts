import { GetObjectCommand, PutObjectCommand, S3Client, S3ServiceException } from '@aws-sdk/client-s3';
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { CONFIG, type Config } from '../../core/config';

export const CHAT_ARCHIVE_STORAGE = Symbol('chat archive storage');

export interface ChatArchiveStorage {
  read(key: string): Promise<Buffer>;
  writeOnce(key: string, contents: Buffer): Promise<void>;
}

@Injectable()
export class R2ChatArchiveStorage implements ChatArchiveStorage, OnModuleDestroy {
  private readonly client?: S3Client;
  private readonly bucket?: string;

  constructor(@Inject(CONFIG) config: Config) {
    const { CHAT_ARCHIVE_R2_ENDPOINT: endpoint, CHAT_ARCHIVE_R2_BUCKET: bucket,
      CHAT_ARCHIVE_R2_ACCESS_KEY_ID: accessKeyId, CHAT_ARCHIVE_R2_SECRET_ACCESS_KEY: secretAccessKey } = config;
    if (endpoint && bucket && accessKeyId && secretAccessKey) {
      this.bucket = bucket;
      this.client = new S3Client({
        endpoint, region: 'auto', forcePathStyle: true, credentials: { accessKeyId, secretAccessKey },
        requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
      });
    }
  }

  async read(key: string) {
    if (!this.client) throw new Error('Chưa cấu hình kho lưu trữ hội thoại.');
    const response = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }), { abortSignal: AbortSignal.timeout(20_000) });
    if (!response.Body) throw new Error('Không đọc được bản lưu trữ hội thoại.');
    return Buffer.from(await response.Body.transformToByteArray());
  }

  async writeOnce(key: string, contents: Buffer) {
    if (!this.client) throw new Error('Chưa cấu hình kho lưu trữ hội thoại.');
    try {
      await this.client.send(new PutObjectCommand({
        Bucket: this.bucket, Key: key, Body: contents, IfNoneMatch: '*', ContentType: 'application/gzip',
      }), { abortSignal: AbortSignal.timeout(20_000) });
    } catch (error) {
      // A retry can find an object already written. The caller reads and verifies it before altering the database.
      if (!(error instanceof S3ServiceException) || error.$metadata.httpStatusCode !== 412) throw error;
    }
  }

  onModuleDestroy() {
    this.client?.destroy();
  }
}
