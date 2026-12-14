import { fnv1aString } from './hash.js';

/**
 * Ordered catalog of definitions (weapons, abilities, effects, terrain...)
 * registered by the game, never by the core. The state refers to entries by
 * their numeric index, which depends only on registration order, so it
 * stays an integer and hashes the same on every peer.
 */
export class Registry<T extends { readonly id: string }> {
  /** What the registry holds, used in error messages (e.g. `weapon`). */
  readonly kind: string;
  readonly #items: T[] = [];
  readonly #index = new Map<string, number>();
  #frozen = false;

  constructor(kind: string) {
    this.kind = kind;
  }

  /** Adds a definition and returns its index. */
  register(def: T): number {
    if (this.#frozen) throw new Error(`${this.kind} registry is frozen`);
    if (this.#index.has(def.id)) throw new Error(`${this.kind} "${def.id}" is already registered`);
    this.#items.push(def);
    this.#index.set(def.id, this.#items.length - 1);
    return this.#items.length - 1;
  }

  /** Stops further registration (call when a match starts). */
  freeze(): this {
    this.#frozen = true;
    return this;
  }

  /** Whether registration is closed. */
  get frozen(): boolean {
    return this.#frozen;
  }

  /** How many definitions are registered. */
  get size(): number {
    return this.#items.length;
  }

  /** The definition at an index. Throws if there is none. */
  at(index: number): T {
    const item = this.#items[index];
    if (item === undefined) throw new RangeError(`${this.kind} #${index} does not exist`);
    return item;
  }

  /** The definition with this id, if registered. */
  find(id: string): T | undefined {
    const i = this.#index.get(id);
    return i === undefined ? undefined : this.#items[i];
  }

  /** Index of `id`; throws when it is missing. */
  indexOf(id: string): number {
    const i = this.#index.get(id);
    if (i === undefined) throw new Error(`unknown ${this.kind} "${id}"`);
    return i;
  }

  /** Every definition, in registration order. */
  all(): readonly T[] {
    return this.#items;
  }

  /**
   * Hash of the ids in order. Peers compare fingerprints before a match:
   * different content means guaranteed desyncs.
   */
  fingerprint(): number {
    return fnv1aString(`${this.kind}:${this.#items.map((i) => i.id).join(',')}`);
  }
}

/** One step of a simulation: reads the frame's inputs and changes the state in place. */
export type System<S> = (state: S, inputs: readonly number[]) => void;

/**
 * Ordered list of systems that make up one simulation step. Games (and
 * games built on top of games) can insert their own systems around the
 * existing ones without editing them.
 */
export class Pipeline<S> {
  readonly #systems: { name: string; run: System<S> }[] = [];

  /** Appends a system at the end. */
  add(name: string, run: System<S>): this {
    return this.#insert(this.#systems.length, name, run);
  }

  /** Inserts a system right before another one. */
  before(existing: string, name: string, run: System<S>): this {
    return this.#insert(this.#find(existing), name, run);
  }

  /** Inserts a system right after another one. */
  after(existing: string, name: string, run: System<S>): this {
    return this.#insert(this.#find(existing) + 1, name, run);
  }

  /** System names, in run order. */
  get names(): string[] {
    return this.#systems.map((s) => s.name);
  }

  /** Runs every system, in order, on one frame. */
  run(state: S, inputs: readonly number[]): void {
    for (const s of this.#systems) s.run(state, inputs);
  }

  #find(name: string): number {
    const i = this.#systems.findIndex((s) => s.name === name);
    if (i < 0) throw new Error(`no system named "${name}"`);
    return i;
  }

  #insert(at: number, name: string, run: System<S>): this {
    if (this.#systems.some((s) => s.name === name))
      throw new Error(`system "${name}" already exists`);
    this.#systems.splice(at, 0, { name, run });
    return this;
  }
}
