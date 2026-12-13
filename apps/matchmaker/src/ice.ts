import { createHmac } from 'node:crypto';
import type { IceServer } from '@tickback/protocol';

export interface IceConfig {
  /** STUN servers, always sent (default: a public one). */
  readonly stun?: readonly string[];
  /** TURN URLs, e.g. `turn:turn.example.com:3478?transport=udp`, `turns:turn.example.com:5349`. */
  readonly turn?: readonly string[];
  /** coturn `static-auth-secret`: credentials are minted per player and expire. */
  readonly turnSecret?: string;
  /** Fixed credentials instead (hosted TURN services often give these). */
  readonly turnUsername?: string;
  readonly turnPassword?: string;
  /** Lifetime of minted credentials, in seconds. */
  readonly ttlSeconds?: number;
}

const PUBLIC_STUN = ['stun:stun.l.google.com:19302'];

/**
 * The ICE servers handed to one player of one match. With a TURN secret,
 * credentials follow the TURN REST API scheme that coturn checks without
 * any shared database: `username = <expiry>:<label>`, `credential =
 * base64(HMAC-SHA1(secret, username))`. They expire on their own, so a
 * leaked credential is only good for a while and only says which match it
 * came from.
 */
export function iceServersFor(
  config: IceConfig,
  label: string,
  nowMs: number = Date.now(),
): IceServer[] {
  const servers: IceServer[] = [{ urls: [...(config.stun ?? PUBLIC_STUN)] }];
  const turn = config.turn ?? [];
  if (turn.length === 0) return servers;
  if (config.turnSecret) {
    const expiry = Math.floor(nowMs / 1000) + (config.ttlSeconds ?? 3600);
    const username = `${expiry}:${label}`;
    // HMAC-SHA1 is what the TURN REST API scheme (and coturn) specify. As a MAC
    // it is still sound: SHA-1's known weakness is collisions, which HMAC does not rely on.
    const credential = createHmac('sha1', config.turnSecret).update(username).digest('base64');
    servers.push({ urls: [...turn], username, credential });
  } else if (config.turnUsername && config.turnPassword) {
    servers.push({
      urls: [...turn],
      username: config.turnUsername,
      credential: config.turnPassword,
    });
  }
  return servers;
}

/** Reads the ICE settings from the environment. */
export function iceConfigFromEnv(env: NodeJS.ProcessEnv): IceConfig {
  const list = (v: string | undefined) =>
    (v ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  return {
    ...(env.STUN_URLS ? { stun: list(env.STUN_URLS) } : {}),
    turn: list(env.TURN_URLS),
    ...(env.TURN_SECRET ? { turnSecret: env.TURN_SECRET } : {}),
    ...(env.TURN_USERNAME ? { turnUsername: env.TURN_USERNAME } : {}),
    ...(env.TURN_PASSWORD ? { turnPassword: env.TURN_PASSWORD } : {}),
    ...(env.TURN_TTL ? { ttlSeconds: Number(env.TURN_TTL) } : {}),
  };
}
