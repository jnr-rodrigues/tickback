import { decodeRuns, encodeRuns, parseReplay, type Replay } from '@tickback/protocol';

/** What the game says about a replay of a match the server arranged. */
export type Verdict =
  | { readonly ok: true; readonly winner: number; readonly frames: number }
  | { readonly ok: false; readonly reason: string };

/**
 * Game-specific re-simulation, registered by whoever runs the matchmaker
 * (the arena's lives in `examples/arena/src/verify.ts`). `winner` is the
 * winning team (0 or 1, in the order of the `match` message's players: the
 * first half is team 0), or -1 when the replay ends before anyone won.
 */
export type Verifier = (replay: Replay, match: { seed: number; players: number }) => Verdict;

/** Loads a verifier module (`export function verify`) from a path or URL. */
export async function loadVerifier(specifier: string): Promise<Verifier> {
  const mod = (await import(specifier)) as { verify?: Verifier };
  if (typeof mod.verify !== 'function') throw new Error(`${specifier} does not export verify()`);
  return mod.verify;
}

export type CrossCheck =
  { readonly ok: true; readonly replay: Replay } | { readonly ok: false; readonly reason: string };

/**
 * Checks that replays sent by different players tell the same story: same
 * build and settings, and identical inputs for every player over the frames
 * they share. A player can only invent their own inputs, never the
 * opponent's, so a tampered replay disagrees with the other one. Returns the
 * shared part as one replay, ready to re-simulate.
 */
export function crossCheck(raw: readonly unknown[]): CrossCheck {
  let replays: Replay[];
  try {
    replays = raw.map((r) => parseReplay(r));
  } catch (error) {
    return { ok: false, reason: `invalid replay: ${(error as Error).message}` };
  }
  const [first, ...rest] = replays;
  if (!first) return { ok: false, reason: 'no replay' };
  const settings = JSON.stringify(first.settings);
  for (const r of rest) {
    if (r.fingerprint !== first.fingerprint || r.inputWords !== first.inputWords)
      return { ok: false, reason: 'replays come from different builds' };
    if (JSON.stringify(r.settings) !== settings)
      return { ok: false, reason: 'replays disagree on the settings' };
  }
  const frames = Math.min(...replays.map((r) => r.frames));
  const words = first.inputWords;
  const inputs = first.inputs.map((runs) => decodeRuns(runs).slice(0, frames * words));
  for (const r of rest) {
    for (let p = 0; p < inputs.length; p++) {
      const theirs = decodeRuns(r.inputs[p] ?? []);
      const mine = inputs[p] as number[];
      for (let i = 0; i < frames * words; i++) {
        if (theirs[i] !== mine[i]) {
          const frame = Math.floor(i / words);
          return { ok: false, reason: `inputs of player ${p + 1} differ at frame ${frame}` };
        }
      }
    }
  }
  return {
    ok: true,
    replay: {
      ...first,
      frames,
      inputs: inputs.map((list) => encodeRuns(list, words)),
      checksums: first.checksums.filter(([f]) => f <= frames),
    },
  };
}
