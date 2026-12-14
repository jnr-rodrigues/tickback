import { fnv1aWords } from './hash.js';
import type { RngHolder } from './random.js';

/** A component: a named set of int32 fields (use Fixed for fractional values). */
export interface Component<F extends string = string> {
  /** Unique name, used in errors and snapshots. */
  readonly name: string;
  /** The component's fields, in storage order. */
  readonly fields: readonly F[];
}

/** Declares a component and its fields. Register the same components, in the same order, on every peer. */
export const defineComponent = <const F extends readonly string[]>(
  name: string,
  fields: F,
): Component<F[number]> => ({ name, fields });

/** Entity handle: slot index in the low 16 bits, slot generation above it. */
export type Entity = number;

/** Options for {@link World}. */
export interface WorldOptions {
  /** Maximum simultaneous entities (fixed, so the state has a fixed size). */
  readonly capacity: number;
  /** Up to 31 components. Order matters: every peer must register the same list. */
  readonly components: readonly Component[];
  /** Seed of the world's random number generator (default 1). */
  readonly seed?: number;
}

const ALIVE = 1 << 31;
const MAX_COMPONENTS = 31;
const H_FRAME = 0;
const H_RNG = 1;
const H_HIGH_WATER = 2;
const H_FREE = 3;
const HEADER = 4;

/**
 * How a world's components are laid out in memory. Built from `WorldOptions`.
 * @internal
 */
export interface Layout {
  /** Maximum simultaneous entities. */
  readonly capacity: number;
  /** Registered components, in order. */
  readonly components: readonly Component[];
  /** Each component's bit in an entity's mask. */
  readonly bit: ReadonlyMap<Component, number>;
  /** Where each component's fields start in the data. */
  readonly fieldOffset: ReadonlyMap<Component, readonly number[]>;
  /** Total size of the state, in int32 words. */
  readonly words: number;
}

function makeLayout(options: WorldOptions): Layout {
  const { capacity, components } = options;
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 0xffff) {
    throw new RangeError('capacity must be an integer in [1, 65535]');
  }
  if (components.length > MAX_COMPONENTS) {
    throw new RangeError(`at most ${MAX_COMPONENTS} components`);
  }
  const bit = new Map<Component, number>();
  const fieldOffset = new Map<Component, number[]>();
  // [header][generation × cap][mask × cap][free list × cap][field columns × cap]
  let offset = HEADER + capacity * 3;
  components.forEach((c, i) => {
    if (bit.has(c)) throw new Error(`component ${c.name} registered twice`);
    bit.set(c, 1 << i);
    fieldOffset.set(
      c,
      c.fields.map(() => {
        const at = offset;
        offset += capacity;
        return at;
      }),
    );
  });
  return { capacity, components, bit, fieldOffset, words: offset };
}

/**
 * Deterministic entity/component storage. The whole world (frame, RNG,
 * entities and every component field) lives in **one Int32Array**, so:
 *
 * - `clone()` / `copyFrom()` are a single typed-array copy (cheap snapshots);
 * - `hash()` is one pass over contiguous memory (desync checksums);
 * - `serialize()` is the bytes, ready for replays;
 * - iteration order depends only on the history of creates and destroys.
 */
export class World implements RngHolder {
  readonly #layout: Layout;
  readonly #data: Int32Array;
  readonly #generation: Int32Array;
  readonly #mask: Int32Array;
  readonly #free: Int32Array;

  constructor(options: WorldOptions);
  /** @internal Used by `clone()`: wraps existing data with a known layout. */
  constructor(layout: Layout, data: Int32Array);
  constructor(a: WorldOptions | Layout, data?: Int32Array) {
    this.#layout = 'words' in a ? a : makeLayout(a);
    const cap = this.#layout.capacity;
    this.#data = data ?? new Int32Array(this.#layout.words);
    this.#generation = this.#data.subarray(HEADER, HEADER + cap);
    this.#mask = this.#data.subarray(HEADER + cap, HEADER + cap * 2);
    this.#free = this.#data.subarray(HEADER + cap * 2, HEADER + cap * 3);
    if (!data) this.rng = ('seed' in a ? (a.seed ?? 1) : 1) | 0;
  }

  /** Maximum simultaneous entities. */
  get capacity(): number {
    return this.#layout.capacity;
  }

  /** Frame counter, stored in the state so it rolls back with it. */
  get frame(): number {
    return this.#data[H_FRAME] as number;
  }
  set frame(value: number) {
    this.#data[H_FRAME] = value;
  }

  /** Random number generator state (see `RngHolder`). */
  get rng(): number {
    return this.#data[H_RNG] as number;
  }
  set rng(value: number) {
    this.#data[H_RNG] = value;
  }

  /** Number of live entities. */
  get count(): number {
    return (this.#data[H_HIGH_WATER] as number) - (this.#data[H_FREE] as number);
  }

  /** Creates an entity. Throws when the world is full. */
  create(): Entity {
    const d = this.#data;
    let index: number;
    const free = d[H_FREE] as number;
    if (free > 0) {
      index = this.#free[free - 1] as number;
      d[H_FREE] = free - 1;
    } else {
      index = d[H_HIGH_WATER] as number;
      if (index >= this.#layout.capacity) throw new RangeError('world is full');
      d[H_HIGH_WATER] = index + 1;
    }
    this.#mask[index] = ALIVE;
    return ((this.#generation[index] as number) << 16) | index;
  }

  /** Destroys an entity; its handle becomes stale (a later entity in the same slot gets a new generation). */
  destroy(e: Entity): void {
    if (!this.isAlive(e)) return;
    const index = e & 0xffff;
    for (const c of this.#layout.components) {
      if (((this.#mask[index] as number) & this.#bit(c)) !== 0) this.#clear(index, c);
    }
    this.#mask[index] = 0;
    this.#generation[index] = ((this.#generation[index] as number) + 1) & 0x7fff;
    const free = this.#data[H_FREE] as number;
    this.#free[free] = index;
    this.#data[H_FREE] = free + 1;
  }

  /** Whether the handle still points at a live entity. */
  isAlive(e: Entity): boolean {
    const index = e & 0xffff;
    return (
      e >= 0 &&
      index < (this.#data[H_HIGH_WATER] as number) &&
      ((this.#mask[index] as number) & ALIVE) !== 0 &&
      this.#generation[index] === e >>> 16
    );
  }

  /** Adds a component to an entity, with optional initial values (others start at 0). */
  add<F extends string>(e: Entity, c: Component<F>, values?: Partial<Record<F, number>>): void {
    this.#assertAlive(e);
    const index = e & 0xffff;
    this.#mask[index] = (this.#mask[index] as number) | this.#bit(c);
    if (values) {
      const offsets = this.#offsets(c);
      c.fields.forEach((f, i) => {
        const v = values[f];
        if (v !== undefined) this.#data[(offsets[i] as number) + index] = v;
      });
    }
  }

  /** Removes a component from an entity, if it has it. */
  remove(e: Entity, c: Component): void {
    if (!this.has(e, c)) return;
    const index = e & 0xffff;
    this.#mask[index] = (this.#mask[index] as number) & ~this.#bit(c);
    this.#clear(index, c);
  }

  /** Whether an entity has a component. */
  has(e: Entity, c: Component): boolean {
    return this.isAlive(e) && ((this.#mask[e & 0xffff] as number) & this.#bit(c)) !== 0;
  }

  /** Reads a field. Throws if the entity lacks the component. */
  get<F extends string>(e: Entity, c: Component<F>, field: F): number {
    if (!this.has(e, c)) throw new Error(`entity ${e} has no ${c.name}`);
    return this.#data[this.#offset(c, field) + (e & 0xffff)] as number;
  }

  /** Writes a field. Throws if the entity lacks the component. */
  set<F extends string>(e: Entity, c: Component<F>, field: F, value: number): void {
    if (!this.has(e, c)) throw new Error(`entity ${e} has no ${c.name}`);
    this.#data[this.#offset(c, field) + (e & 0xffff)] = value;
  }

  /**
   * Direct column access for hot loops: `col[indexOf(e)]`. The view stays
   * valid for the lifetime of this world.
   */
  column<F extends string>(c: Component<F>, field: F): Int32Array {
    const at = this.#offset(c, field);
    return this.#data.subarray(at, at + this.#layout.capacity);
  }

  /** Live entities that have every listed component, in slot order. */
  query(...components: Component[]): Entity[] {
    let need = ALIVE;
    for (const c of components) need |= this.#bit(c);
    const out: Entity[] = [];
    const high = this.#data[H_HIGH_WATER] as number;
    for (let i = 0; i < high; i++) {
      if (((this.#mask[i] as number) & need) === need) {
        out.push(((this.#generation[i] as number) << 16) | i);
      }
    }
    return out;
  }

  /** An independent copy, for rollback snapshots. */
  clone(): World {
    return new World(this.#layout, this.#data.slice());
  }

  /** Overwrites this world with another of the same layout (restore a snapshot). */
  copyFrom(other: World): void {
    if (other.#layout !== this.#layout) throw new Error('worlds have different layouts');
    this.#data.set(other.#data);
  }

  /** Hash of the whole state, for checksums. */
  hash(): number {
    return fnv1aWords(this.#data);
  }

  /** The whole state as bytes (little-endian), for saving or sending. */
  serialize(): Uint8Array {
    const out = new Uint8Array(this.#data.length * 4);
    const view = new DataView(out.buffer);
    this.#data.forEach((w, i) => {
      view.setInt32(i * 4, w, true);
    });
    return out;
  }

  /** Restores a world written by `serialize()` from a world with the same layout. */
  deserialize(bytes: Uint8Array): void {
    if (bytes.length !== this.#data.length * 4) throw new Error('snapshot size does not match');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < this.#data.length; i++) this.#data[i] = view.getInt32(i * 4, true);
  }

  #bit(c: Component): number {
    const bit = this.#layout.bit.get(c);
    if (bit === undefined) throw new Error(`unknown component ${c.name}`);
    return bit;
  }

  #offsets(c: Component): readonly number[] {
    const offsets = this.#layout.fieldOffset.get(c);
    if (!offsets) throw new Error(`unknown component ${c.name}`);
    return offsets;
  }

  #offset(c: Component, field: string): number {
    const i = c.fields.indexOf(field);
    if (i < 0) throw new Error(`${c.name} has no field ${field}`);
    return this.#offsets(c)[i] as number;
  }

  #clear(index: number, c: Component): void {
    for (const at of this.#offsets(c)) this.#data[at + index] = 0;
  }

  #assertAlive(e: Entity): void {
    if (!this.isAlive(e)) throw new Error(`entity ${e} is not alive`);
  }
}

/** Slot index of an entity, for `World.column` access. */
export const indexOf = (e: Entity): number => e & 0xffff;
