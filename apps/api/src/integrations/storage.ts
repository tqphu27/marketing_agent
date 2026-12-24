import { DeleteObjectCommand, GetObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { createReadStream, createWriteStream } from 'node:fs';
import { link, mkdir, mkdtemp, open, rm, stat, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PassThrough, Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { CONFIG, type Config } from '../core/config';
import { ApiError } from '../core/http';
import { conflict, ruleViolation } from '../core/domain-error';
import { objectSize, putNewObject, s3Client, type S3Settings } from './s3';

export const STORAGE_PROVIDER = Symbol('campaign.storage');

export interface StorageProvider {
  write(key: string, stream: Readable, expect: { size: number; mime: string }): Promise<void>;
  exists(key: string, size: number): Promise<boolean>;
  /** Reads the whole file, or the inclusive byte range [start, end]. */
  read(key: string, range?: { start: number; end: number }): Readable;
  remove(key: string): Promise<void>;
}

const alreadyUploaded = () => conflict('Tệp này đã được tải lên.');

/** Streams an upload into `path`, refusing anything whose size or leading bytes differ from what was registered. */
async function receiveChecked(stream: Readable, path: string, expect: { size: number; mime: string }) {
  let bytes = 0;
  const metered = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      bytes += chunk.length;
      if (bytes > expect.size) return done(new ApiError(413, 'UPLOAD_TOO_LARGE', 'Tệp lớn hơn dung lượng đã đăng ký.'));
      done(null, chunk);
    },
  });
  // Preserve the HTTP request stream so an invalid upload still receives a JSON error.
  const disconnected = () => metered.destroy(new Error('Upload connection closed'));
  stream.once('aborted', disconnected);
  try {
    await pipeline(stream.pipe(metered), createWriteStream(path, { mode: 0o600, flags: 'wx' }));
  } finally {
    stream.off('aborted', disconnected);
  }
  if (bytes !== expect.size || !await matchesMime(path, expect.mime)) {
    throw ruleViolation('INVALID_FILE_CONTENT', 'Nội dung hoặc dung lượng tệp không khớp với thông tin đã đăng ký.');
  }
}

async function matchesMime(path: string, mime: string) {
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(16);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const head = buffer.subarray(0, bytesRead);
    switch (mime) {
      case 'image/jpeg': return head.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
      case 'image/png': return head.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      case 'image/webp': return head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP';
      case 'image/heic':
      case 'image/heif': return head.toString('ascii', 4, 8) === 'ftyp'
        && ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(head.toString('ascii', 8, 12));
      case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
        return head.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
      case 'application/pdf': return head.toString('ascii', 0, 5) === '%PDF-';
      case 'video/mp4':
      case 'video/quicktime': return ['ftyp', 'mdat', 'moov', 'wide'].includes(head.toString('ascii', 4, 8));
      default: return false;
    }
  } finally {
    await handle.close();
  }
}

@Injectable()
export class LocalStorageProvider implements StorageProvider {
  private readonly root: string;

  constructor(@Inject(CONFIG) config: Config) {
    this.root = resolve(config.STORAGE_LOCAL_DIR);
  }

  async write(key: string, stream: Readable, expect: { size: number; mime: string }) {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const destination = join(this.root, key);
    const temporary = `${destination}.${randomUUID()}.part`;
    try {
      await receiveChecked(stream, temporary, expect);
      try {
        await link(temporary, destination);
      } catch (error) {
        if (typeof error === 'object' && error && 'code' in error && error.code === 'EEXIST') {
          throw alreadyUploaded();
        }
        throw error;
      }
    } finally {
      await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
  }

  async exists(key: string, size: number) {
    try {
      const file = await stat(join(this.root, key));
      return file.isFile() && file.size === size;
    } catch (error) {
      if (typeof error === 'object' && error && 'code' in error && error.code === 'ENOENT') return false;
      throw error;
    }
  }

  read(key: string, range?: { start: number; end: number }) {
    return createReadStream(join(this.root, key), range);
  }

  async remove(key: string) {
    try {
      await unlink(join(this.root, key));
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error;
    }
  }
}

/**
 * Any S3-compatible service (Cloudflare R2 in production). The bucket stays private: bytes are only served through
 * the API's signed links. An upload is checked on local disk first, so an invalid file never reaches the bucket.
 */
export class S3StorageProvider implements StorageProvider, OnModuleDestroy {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(settings: S3Settings) {
    this.client = s3Client(settings);
    this.bucket = settings.bucket;
  }

  async write(key: string, stream: Readable, expect: { size: number; mime: string }) {
    const directory = await mkdtemp(join(tmpdir(), 'campaign-upload-'));
    try {
      const temporary = join(directory, 'upload');
      await receiveChecked(stream, temporary, expect);
      if (!await putNewObject(this.client, this.bucket, key, temporary, expect.size, expect.mime)) throw alreadyUploaded();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  async exists(key: string, size: number) {
    return await objectSize(this.client, this.bucket, key) === size;
  }

  read(key: string, range?: { start: number; end: number }) {
    const output = new PassThrough();
    const abort = new AbortController();
    output.once('close', () => abort.abort());
    this.client.send(new GetObjectCommand({
      Bucket: this.bucket, Key: key, Range: range ? `bytes=${range.start}-${range.end}` : undefined,
    }), { abortSignal: abort.signal }).then(async (response) => {
      // A failed or cancelled transfer destroys `output`, which is where the reader hears about it.
      await pipeline(response.Body as Readable, output).catch(() => undefined);
    }).catch((error: Error) => output.destroy(error));
    return output;
  }

  async remove(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  onModuleDestroy() {
    this.client.destroy();
  }
}

export function s3StorageSettings(config: Config): S3Settings {
  return {
    endpoint: config.STORAGE_S3_ENDPOINT!, region: config.STORAGE_S3_REGION, bucket: config.STORAGE_S3_BUCKET!,
    accessKeyId: config.STORAGE_S3_ACCESS_KEY_ID!, secretAccessKey: config.STORAGE_S3_SECRET_ACCESS_KEY!,
  };
}

export function createStorageProvider(config: Config): StorageProvider {
  return config.STORAGE_DRIVER === 's3' ? new S3StorageProvider(s3StorageSettings(config)) : new LocalStorageProvider(config);
}
