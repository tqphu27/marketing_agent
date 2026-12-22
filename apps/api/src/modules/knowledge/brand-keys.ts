import { Inject, Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { lockBrand } from '../assistant/credit-balance';
import type { ModelProvider } from './model-client';

/** Anything that looks like a provider's key; providers sometimes repeat part of one in an error. */
const keyLike = /\b(?:sk-|AIza|AQ\.|apify_api_)[\w*.-]{6,}/g;
/** An error as it may be stored or shown: without the key it was made with, or any other. */
export const withoutKeys = (text: string, ...keys: (string | undefined)[]) => keys
  .reduce<string>((clean, key) => (key ? clean.split(key).join('[khoá]') : clean), text).replace(keyLike, '[khoá]');

/** A brand's key cannot be read. Never answered with the system's key: the brand asked to pay by itself. */
export class BrandKeyError extends Error {}

/**
 * The keys brands bring (design 6.4), encrypted with AES-256-GCM. Nothing offers them to owners yet. A key leaves this
 * class only to make a call; everything else sees `last4`.
 */
@Injectable()
export class BrandKeys {
  private readonly secrets: Map<string, Buffer>;

  constructor(@Inject(CONFIG) config: Config, private readonly database: Database) {
    this.secrets = new Map((config.KEY_ENCRYPTION_SECRET ?? '').split(',').filter(Boolean).map((part) => {
      const [id, value] = part.trim().split(':');
      return [id, Buffer.from(value, 'base64')];
    }));
  }

  /** False on a server with no KEY_ENCRYPTION_SECRET: no key can be saved. */
  get ready() {
    return this.secrets.size > 0;
  }

  /** The row's brand and provider are part of the seal, so a ciphertext copied to another brand does not open. */
  private seal(brandId: string, provider: ModelProvider, key: string) {
    const [current] = this.secrets;
    if (!current) throw new BrandKeyError('Máy chủ chưa có KEY_ENCRYPTION_SECRET.');
    const [keyId, secret] = current;
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', secret, iv);
    cipher.setAAD(Buffer.from(`${brandId}:${provider}`));
    const body = Buffer.concat([cipher.update(key, 'utf8'), cipher.final()]);
    return { keyId, ciphertext: Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64') };
  }

  private unseal(row: { brandId: string; provider: string; keyId: string; ciphertext: string }) {
    const secret = this.secrets.get(row.keyId);
    if (!secret) throw new BrandKeyError('Máy chủ không còn khoá mã hoá đã dùng cho khoá riêng này.');
    const data = Buffer.from(row.ciphertext, 'base64');
    try {
      const decipher = createDecipheriv('aes-256-gcm', secret, data.subarray(0, 12), { authTagLength: 16 });
      decipher.setAAD(Buffer.from(`${row.brandId}:${row.provider}`));
      decipher.setAuthTag(data.subarray(12, 28));
      return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
    } catch {
      throw new BrandKeyError('Không giải mã được khoá riêng của thương hiệu.');
    }
  }

  /** Saves a key and retires the one before it. Returns what may be shown. */
  async save(brandId: string, provider: ModelProvider, key: string, userId: string) {
    const clean = key.trim();
    if (clean.length < 20 || /\s/.test(clean)) throw new BrandKeyError('Khoá không đúng dạng.');
    const sealed = this.seal(brandId, provider, clean);
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      await tx.brandProviderKey.updateMany({ where: { brandId, provider, revokedAt: null }, data: { revokedAt: new Date() } });
      return tx.brandProviderKey.create({ data: { brandId, provider, ...sealed, last4: clean.slice(-4), createdById: userId }, select: { id: true, provider: true, last4: true, createdAt: true } });
    });
  }

  /** Later calls go back to the system's key. */
  async revoke(brandId: string, provider: ModelProvider) {
    await this.database.brandProviderKey.updateMany({ where: { brandId, provider, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  /** The key to call with, or null when the brand has none. Throws when there is one that cannot be read. */
  async find(brandId: string, provider: ModelProvider): Promise<{ id: string; key: string } | null> {
    const row = await this.database.brandProviderKey.findFirst({ where: { brandId, provider, revokedAt: null }, orderBy: { createdAt: 'desc' } });
    if (!row) return null;
    try {
      return { id: row.id, key: this.unseal(row) };
    } catch (error) {
      await this.used(row.id, error instanceof Error ? error.message : 'Không đọc được khoá.');
      throw error;
    }
  }

  /** Records how the last call with it went. `error` must already be free of keys. */
  async used(id: string, error: string | null) {
    await this.database.brandProviderKey.updateMany({ where: { id }, data: { lastError: error?.slice(0, 300) ?? null, ...(error ? {} : { lastUsedAt: new Date() }) } });
  }

  /** Encrypts with the first secret whatever an older one still holds; after it the older one can go. Returns how many. */
  async rotate() {
    const [current] = this.secrets;
    if (!current) return 0;
    const old = await this.database.brandProviderKey.findMany({ where: { revokedAt: null, keyId: { in: [...this.secrets.keys()].filter((id) => id !== current[0]) } } });
    for (const row of old) {
      await this.database.brandProviderKey.updateMany({ where: { id: row.id, keyId: row.keyId }, data: this.seal(row.brandId, row.provider as ModelProvider, this.unseal(row)) });
    }
    return old.length;
  }
}
