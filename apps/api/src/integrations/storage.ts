import { Inject, Injectable } from '@nestjs/common';
import { createReadStream, createWriteStream } from 'node:fs';
import { link, mkdir, open, stat, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { CONFIG, type Config } from '../core/config';
import { ApiError } from '../core/http';
import { conflict, ruleViolation } from '../core/domain-error';

export const STORAGE_PROVIDER = Symbol('campaign.storage');

export interface StorageProvider {
  write(key: string, stream: Readable, expect: { size: number; mime: string }): Promise<void>;
  exists(key: string, size: number): Promise<boolean>;
  /** Reads the whole file, or the inclusive byte range [start, end]. */
  read(key: string, range?: { start: number; end: number }): Readable;
  remove(key: string): Promise<void>;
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
    let bytes = 0;
    const metered = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        bytes += chunk.length;
        if (bytes > expect.size) return done(new ApiError(413, 'UPLOAD_TOO_LARGE', 'Tệp lớn hơn dung lượng đã đăng ký.'));
        done(null, chunk);
      },
    });
    try {
      // Preserve the HTTP request stream so an invalid upload still receives a JSON error.
      const disconnected = () => metered.destroy(new Error('Upload connection closed'));
      stream.once('aborted', disconnected);
      try {
        await pipeline(stream.pipe(metered), createWriteStream(temporary, { mode: 0o600, flags: 'wx' }));
      } finally {
        stream.off('aborted', disconnected);
      }
      if (bytes !== expect.size || !await this.matchesMime(temporary, expect.mime)) {
        throw ruleViolation('INVALID_FILE_CONTENT', 'Nội dung hoặc dung lượng tệp không khớp với thông tin đã đăng ký.');
      }
      try {
        await link(temporary, destination);
      } catch (error) {
        if (typeof error === 'object' && error && 'code' in error && error.code === 'EEXIST') {
          throw conflict('Tệp này đã được tải lên.');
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

  private async matchesMime(path: string, mime: string) {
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
}
