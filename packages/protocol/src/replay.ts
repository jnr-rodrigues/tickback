import { isOptions, MAX_INPUT_WORDS } from './index.js';

/** Marks a JSON file as a tickback replay. */
export const REPLAY_FORMAT = 'tickback-replay' as const;
/**
 * Version of the replay format. Version 1 files (one input word, no
 * `inputWords`) still load; anything else is refused with a clear message.
 */
export const REPLAY_VERSION = 2 as const;

/**
 * One input repeated `count` frames in a row: its `inputWords` words, then
 * the count (`[bits, count]` with one word).
 */
export type InputRun = readonly number[];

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
  /** 32-bit words in one player's input per frame. */
  readonly inputWords: number;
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

/**
 * Compresses one player's per-frame inputs (inputs rarely change from frame
 * to frame). `values` holds `words` words per frame, frame after frame.
 */
export function encodeRuns(values: readonly number[], words = 1): InputRun[] {
  const runs: number[][] = [];
  for (let at = 0; at + words <= values.length; at += words) {
    const last = runs[runs.length - 1];
    let same = last !== undefined;
    for (let w = 0; same && w < words; w++) same = last?.[w] === values[at + w];
    if (same && last) last[words] = (last[words] as number) + 1;
    else runs.push([...values.slice(at, at + words), 1]);
  }
  return runs;
}

/** Expands run-length encoded inputs (see {@link encodeRuns}) to words, frame after frame. */
export function decodeRuns(runs: readonly InputRun[]): number[] {
  const out: number[] = [];
  for (const run of runs) {
    const words = run.length - 1;
    const count = run[words] as number;
    for (let i = 0; i < count; i++) for (let w = 0; w < words; w++) out.push(run[w] as number);
  }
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
  if (r.version !== REPLAY_VERSION && r.version !== 1) {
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
  // Version 1 had no inputWords: always one word.
  const words = r.version === 1 ? 1 : r.inputWords;
  if (!isUint(words) || words < 1 || words > MAX_INPUT_WORDS) return fail('bad input words');
  if (!isUint(r.frames) || (r.frames as number) > MAX_FRAMES) return fail('bad frame count');
  if (!Array.isArray(r.inputs) || r.inputs.length !== s.players)
    return fail('inputs do not match the players');
  for (const runs of r.inputs) {
    if (!Array.isArray(runs)) return fail('bad inputs');
    let total = 0;
    for (const run of runs) {
      if (
        !Array.isArray(run) ||
        run.length !== words + 1 ||
        !run.slice(0, words).every(isUint32) ||
        !isUint(run[words]) ||
        run[words] === 0
      ) {
        return fail('bad input run');
      }
      total += run[words] as number;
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
  return { ...(value as Replay), version: REPLAY_VERSION, inputWords: words };
}

/**
 * True when this build can expect to reproduce the replay exactly: same
 * content and rules. The peer protocol of the recording does not matter, as
 * playback reads the inputs from the file.
 */
export const replayMatchesBuild = (replay: Replay, fingerprint: number): boolean =>
  replay.fingerprint === fingerprint >>> 0;
