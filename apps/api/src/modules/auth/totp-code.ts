import { createHmac, randomBytes } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_SECONDS = 30;

export function base32(bytes: Buffer) {
  let bits = '';
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0');
  return (bits.match(/.{1,5}/g) ?? []).map((chunk) => ALPHABET[Number.parseInt(chunk.padEnd(5, '0'), 2)]).join('');
}

function fromBase32(text: string) {
  let bits = '';
  for (const char of text) bits += ALPHABET.indexOf(char).toString(2).padStart(5, '0');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
}

/** 160 bits, what RFC 4226 recommends and every authenticator app accepts. */
export const newTotpSecret = () => base32(randomBytes(20));
/** 80 bits: cannot be guessed, still short enough to copy onto paper. */
export const newRecoveryCode = () => base32(randomBytes(10));

export const totpStep = (at = Date.now()) => Math.floor(at / 1000 / STEP_SECONDS);

/** RFC 6238 with the settings authenticator apps assume: SHA-1, six digits, 30 seconds. */
export function totpAt(secret: string, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** The step a code belongs to, allowing a phone clock half a minute off either way; null when it is wrong or already used. */
export function matchTotp(secret: string, code: string, lastStep: number, now = totpStep()) {
  return [now, now - 1, now + 1].find((step) => step > lastStep && totpAt(secret, step) === code) ?? null;
}
