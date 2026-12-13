import { fnv1aString } from './hash.js';

/**
 * Ordered catalog of definitions (weapons, abilities, effects, terrain...)
 * registered by the game, never by the core. The state refers to entries by
 * their numeric index, which depends only on registration order, so it
 * stays an integer and hashes the same on every peer.
 */
export class Registry<T extends { readonly id: string }> {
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

  get frozen(): boolean {
    return this.#frozen;
  }

  get size(): number {
    return this.#items.length;
  }

  at(index: number): T {
    const item = this.#items[index];
    if (item === undefined) throw new RangeError(`${this.kind} #${index} does not exist`);
    return item;
  }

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

export type System<S> = (state: S, inputs: readonly number[]) => void;

/**
 * Ordered list of systems that make up one simulation step. Games (and
 * games built on top of games) can insert their own systems around the
 * existing ones without editing them.
 */
export class Pipeline<S> {
  readonly #systems: { name: string; run: System<S> }[] = [];

  add(name: string, run: System<S>): this {
    return this.#insert(this.#systems.length, name, run);
  }

  before(existing: string, name: string, run: System<S>): this {
    return this.#insert(this.#find(existing), name, run);
  }

  after(existing: string, name: string, run: System<S>): this {
    return this.#insert(this.#find(existing) + 1, name, run);
  }

  get names(): string[] {
    return this.#systems.map((s) => s.name);
  }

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
