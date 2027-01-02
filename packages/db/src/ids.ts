import { createHash, randomBytes, randomInt } from 'node:crypto';

function format(bytes: Buffer): string {
  const hex = bytes.toString('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join(
    '-',
  );
}

function stamp(bytes: Buffer, version: number): Buffer {
  bytes.writeUInt8(((bytes[6] ?? 0) & 0x0f) | (version << 4), 6);
  bytes.writeUInt8(((bytes[8] ?? 0) & 0x3f) | 0x80, 8);
  return bytes;
}

/** UUID version 7: opaque, unique, and roughly ordered by time so index inserts stay local. */
export function newId(now: Date = new Date()): string {
  const bytes = randomBytes(16);
  bytes.writeUIntBE(now.getTime(), 0, 6);
  return format(stamp(bytes, 7));
}

const FIXTURE_NAMESPACE = createHash('sha256').update('nutriva-fixtures').digest().subarray(0, 16);

/** UUID version 5: the same name always gives the same ID. Used for fixtures and deduplication. */
export function stableId(...name: string[]): string {
  const digest = createHash('sha1').update(FIXTURE_NAMESPACE).update(name.join('\u0000')).digest();
  return format(stamp(Buffer.from(digest.subarray(0, 16)), 5));
}

/** No 0, 1, I, L, O or U, so a reference survives being read aloud or copied by hand. */
const READABLE = '23456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A short public reference. Random, so it reveals neither volume nor order. */
export function newReference(prefix: string): string {
  const characters = Array.from({ length: 8 }, () => READABLE[randomInt(READABLE.length)]).join('');
  return `${prefix}-${characters.slice(0, 4)}-${characters.slice(4)}`;
}

export function sha256(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

/** A secret handed to a browser. Only its hash is stored. */
export function newToken(prefix: string): string {
  return `${prefix}_${randomBytes(32).toString('base64url')}`;
}
