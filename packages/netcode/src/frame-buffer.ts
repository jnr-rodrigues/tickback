/**
 * Fixed-capacity, frame-indexed ring buffer. Rollback keeps the last N
 * frames of inputs and snapshots; anything older is forgotten.
 */
export class FrameBuffer<T> {
  readonly #frames: Int32Array;
  readonly #values: (T | undefined)[];

  /** How many frames it holds; older frames are overwritten. */
  readonly capacity: number;

  constructor(capacity: number) {
    this.capacity = capacity;
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new RangeError(`capacity must be a positive integer, got ${capacity}`);
    }
    this.#frames = new Int32Array(capacity).fill(-1);
    this.#values = new Array<T | undefined>(capacity);
  }

  /** Stores the value of a frame, replacing the oldest one once full. */
  set(frame: number, value: T): void {
    if (!Number.isInteger(frame) || frame < 0) {
      throw new RangeError(`frame must be a non-negative integer, got ${frame}`);
    }
    const slot = frame % this.capacity;
    this.#frames[slot] = frame;
    this.#values[slot] = value;
  }

  /** The value of a frame, if it is still held. */
  get(frame: number): T | undefined {
    if (frame < 0) return undefined;
    const slot = frame % this.capacity;
    return this.#frames[slot] === frame ? this.#values[slot] : undefined;
  }

  /** Whether the value of a frame is still held. */
  has(frame: number): boolean {
    return frame >= 0 && this.#frames[frame % this.capacity] === frame;
  }
}
