import { isOptions, PROTOCOL_VERSION } from './index.js';

/** Marks a JSON file as a tickback replay. */
export const REPLAY_FORMAT = 'tickback-replay' as const;
/** Version of the replay format; older files are refused with a clear message. */
export const REPLAY_VERSION = 1 as const;

/** One input value repeated `count` frames in a row. */
export type InputRun = readonly [bits: number, count: number];

/**
 * Everything needed to reproduce a match exactly: who, which content and
 * rules (fingerprint), the settings, every player's input for every frame,
 * and periodic checksums to prove the playback matches the original.
 */
export interface Replay {
  /** Always {@link REPLAY_FORMAT}. */
  readonly format: typeof REPLAY_FORMAT;
  /** Always {@link REPLAY_VERSION}. */
  readonly version: typeof REPLAY_VERSION;
  /** Peer protocol version of the build that recorded it. */
  readonly protocol: number;
  /** Content + rules fingerprint of the build that recorded it. */
  readonly fingerprint: number;
  /** The match settings agreed in the handshake. */
  readonly settings: {
    readonly players: number;
    readonly seed: number;
    readonly inputDelay: number;
    /** Game-defined match options (e.g. which map), as agreed in the handshake. */
    readonly options?: readonly number[];
  };
  /** Number of recorded frames. */
  readonly frames: number;
  /** Per player, run-length encoded inputs covering exactly `frames` frames. */
  readonly inputs: readonly (readonly InputRun[])[];
  /** [frame, hash of the state at the start of that frame]. */
  readonly checksums: readonly (readonly [number, number])[];
  /** Free information about the recording (when, which app). */
  readonly meta?: { readonly recordedAt?: string; readonly app?: string };
}

/** A replay file that cannot be used, with a readable reason. */
export class ReplayError extends Error {
  /** Always `'ReplayError'`. */
  override readonly name = 'ReplayError';
}

/** Compresses a list of per-frame inputs (inputs rarely change from frame to frame). */
export function encodeRuns(values: readonly number[]): InputRun[] {
  const runs: [number, number][] = [];
  for (const v of values) {
    const last = runs[runs.length - 1];
    if (last && last[0] === v) last[1]++;
    else runs.push([v, 1]);
  }
  return runs;
}

/** Expands run-length encoded inputs (see {@link encodeRuns}). */
export function decodeRuns(runs: readonly InputRun[]): number[] {
  const out: number[] = [];
  for (const [bits, count] of runs) for (let i = 0; i < count; i++) out.push(bits);
  return out;
}

const isUint = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const isUint32 = (v: unknown): v is number => isUint(v) && (v as number) <= 0xffffffff;
const MAX_FRAMES = 60 * 60 * 60; // one hour at 60 fps

/** Checks untrusted data (e.g. a file the user picked) and returns it as a Replay. */
export function parseReplay(value: unknown): Replay {
  const fail = (why: string): never => {
    throw new ReplayError(`Not a valid replay: ${why}.`);
  };
  if (typeof value !== 'object' || value === null) return fail('not an object');
  const r = value as Record<string, unknown>;
  if (r.format !== REPLAY_FORMAT) return fail('unknown format');
  if (r.version !== REPLAY_VERSION) {
    throw new ReplayError(
      `This replay uses format version ${String(r.version)}; this build reads version ${REPLAY_VERSION}.`,
    );
  }
  if (!isUint(r.protocol)) return fail('bad protocol version');
  if (!isUint32(r.fingerprint)) return fail('bad fingerprint');
  const s = r.settings as Record<string, unknown> | undefined;
  if (
    !s ||
    !isUint(s.players) ||
    (s.players as number) < 1 ||
    (s.players as number) > 16 ||
    !Number.isInteger(s.seed) ||
    !isUint(s.inputDelay) ||
    !isOptions(s.options)
  ) {
    return fail('bad settings');
  }
  if (!isUint(r.frames) || (r.frames as number) > MAX_FRAMES) return fail('bad frame count');
  if (!Array.isArray(r.inputs) || r.inputs.length !== s.players)
    return fail('inputs do not match the players');
  for (const runs of r.inputs) {
    if (!Array.isArray(runs)) return fail('bad inputs');
    let total = 0;
    for (const run of runs) {
      if (
        !Array.isArray(run) ||
        run.length !== 2 ||
        !isUint32(run[0]) ||
        !isUint(run[1]) ||
        run[1] === 0
      ) {
        return fail('bad input run');
      }
      total += run[1] as number;
    }
    if (total !== r.frames) return fail('inputs do not cover every frame');
  }
  if (!Array.isArray(r.checksums)) return fail('bad checksums');
  for (const c of r.checksums) {
    if (
      !Array.isArray(c) ||
      c.length !== 2 ||
      !isUint(c[0]) ||
      !isUint32(c[1]) ||
      (c[0] as number) > (r.frames as number)
    ) {
      return fail('bad checksum');
    }
  }
  return value as Replay;
}

/** True when this build can expect to reproduce the replay exactly. */
export const replayMatchesBuild = (replay: Replay, fingerprint: number): boolean =>
  replay.protocol === PROTOCOL_VERSION && replay.fingerprint === fingerprint >>> 0;
