import { readFileSync } from 'node:fs';
import { rename, writeFile } from 'node:fs/promises';
import { NEW_PLAYER, type Rating } from '@tickback/matchmaking';

/** Where ratings live. Keys are `game:player`. */
export interface RatingStore {
  get(key: string): Rating;
  set(key: string, rating: Rating): void;
  readonly size: number;
}

export class MemoryStore implements RatingStore {
  protected readonly ratings = new Map<string, Rating>();

  get(key: string): Rating {
    return this.ratings.get(key) ?? NEW_PLAYER;
  }

  set(key: string, rating: Rating): void {
    this.ratings.set(key, rating);
  }

  get size(): number {
    return this.ratings.size;
  }
}

/** Memory store saved to a JSON file (written at most once per `delayMs`, atomically). */
export class FileStore extends MemoryStore {
  readonly #path: string;
  readonly #delay: number;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(path: string, delayMs = 2000) {
    super();
    this.#path = path;
    this.#delay = delayMs;
    try {
      const saved = JSON.parse(readFileSync(path, 'utf8')) as Record<string, Rating>;
      for (const [k, v] of Object.entries(saved)) this.ratings.set(k, v);
    } catch {
      // First run: nothing saved yet.
    }
  }

  override set(key: string, rating: Rating): void {
    super.set(key, rating);
    this.#timer ??= setTimeout(() => void this.flush(), this.#delay);
  }

  async flush(): Promise<void> {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    const tmp = `${this.#path}.tmp`;
    await writeFile(tmp, JSON.stringify(Object.fromEntries(this.ratings)));
    await rename(tmp, this.#path);
  }
}
