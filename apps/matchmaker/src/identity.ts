import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I

/** Returns a uniform integer in [0, n). */
export type Pick = (n: number) => number;

/** Unbiased picks from the OS's cryptographic generator. */
export const securePick: Pick = (n) => randomInt(n);

/** Random id from a readable alphabet. */
export function randomCode(length: number, pick: Pick = securePick): string {
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHABET[pick(ALPHABET.length)];
  return out;
}

export const newPlayerId = (): string => `p_${randomBytes(9).toString('base64url')}`;

/**
 * Guest identity: the token is the player id plus an HMAC of it, so players
 * keep their rating across visits without an account, and cannot forge
 * someone else's id.
 */
export class Identity {
  readonly #secret: string;

  constructor(secret: string) {
    if (secret.length < 16) throw new Error('the matchmaker secret needs at least 16 characters');
    this.#secret = secret;
  }

  #mac(id: string): string {
    return createHmac('sha256', this.#secret).update(id).digest('base64url').slice(0, 32);
  }

  issue(id: string): string {
    return `${id}.${this.#mac(id)}`;
  }

  /** The player id in a valid token, or null. */
  verify(token: string): string | null {
    const dot = token.lastIndexOf('.');
    if (dot <= 0) return null;
    const id = token.slice(0, dot);
    const given = Buffer.from(token.slice(dot + 1));
    const expected = Buffer.from(this.#mac(id));
    return given.length === expected.length && timingSafeEqual(given, expected) ? id : null;
  }
}
