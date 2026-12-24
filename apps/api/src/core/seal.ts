import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Seals a short secret with AES-256-GCM under KEY_ENCRYPTION_SECRET (`id:base64`, the first key encrypts, the others only
 * read). `owner` is part of the seal: a value copied to another row does not open.
 */
export class Seal {
  private readonly keys: Map<string, Buffer>;

  constructor(setting: string | undefined) {
    this.keys = new Map((setting ?? '').split(',').filter(Boolean).map((part) => {
      const [id, value] = part.trim().split(':');
      return [id, Buffer.from(value, 'base64')];
    }));
  }

  get ready() {
    return this.keys.size > 0;
  }

  close(owner: string, value: string) {
    const [current] = this.keys;
    if (!current) throw new Error('Máy chủ chưa có KEY_ENCRYPTION_SECRET.');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', current[1], iv).setAAD(Buffer.from(owner));
    const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return `${current[0]}:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')}`;
  }

  /** Null when the key is gone or the value was tampered with. */
  open(owner: string, sealed: string) {
    const [id, value] = sealed.split(':');
    const key = this.keys.get(id);
    if (!key || !value) return null;
    const data = Buffer.from(value, 'base64');
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(owner));
      decipher.setAuthTag(data.subarray(12, 28));
      return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
    } catch {
      return null;
    }
  }
}
