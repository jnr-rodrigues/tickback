import type { Aabb } from './collision.js';
import { type Fixed, FX_SHIFT } from './fixed.js';

/** More cells than this is almost certainly a cell size picked too small. */
const MAX_CELLS = 1 << 22;

const ascending = (a: number, b: number): number => a - b;

/**
 * A uniform grid over static boxes (walls), built once. A query returns the
 * indices of the boxes in the cells an area touches: a superset of the boxes
 * that overlap it, in ascending index order and each once. So code that walks
 * the candidates visits them in the same order as a loop over every box, and
 * results never depend on how the grid stores them.
 *
 * Integer math only: queries give the same answer on every engine.
 */
export class AabbGrid {
  /** Side of a cell, in fixed units. */
  readonly cellSize: Fixed;
  readonly #count: number;
  readonly #originX: number;
  readonly #originY: number;
  readonly #cols: number;
  readonly #rows: number;
  /** Cell c holds `#items[#starts[c] .. #starts[c + 1])`, in ascending order. */
  readonly #starts: Int32Array;
  readonly #items: Int32Array;
  /** Per-box stamp of the last query that returned it (dedupes boxes spanning cells). */
  readonly #seen: Int32Array;
  #stamp = 0;

  /**
   * @param boxes - The static boxes; queries return indices into this array.
   * @param cellSize - Cell side in fixed units. About the size of a typical
   *   box, or of the largest area queried, works well.
   */
  constructor(boxes: readonly Aabb[], cellSize: Fixed) {
    if (!Number.isInteger(cellSize) || cellSize <= 0) {
      throw new RangeError(`cellSize must be a positive integer, got ${cellSize}`);
    }
    this.cellSize = cellSize;
    this.#count = boxes.length;
    let minX = 0;
    let minY = 0;
    let maxX = 0;
    let maxY = 0;
    boxes.forEach((b, i) => {
      if (i === 0 || b.x < minX) minX = b.x;
      if (i === 0 || b.y < minY) minY = b.y;
      if (i === 0 || b.x + b.w > maxX) maxX = b.x + b.w;
      if (i === 0 || b.y + b.h > maxY) maxY = b.y + b.h;
    });
    this.#originX = minX;
    this.#originY = minY;
    this.#cols = boxes.length ? Math.floor((maxX - minX) / cellSize) + 1 : 0;
    this.#rows = boxes.length ? Math.floor((maxY - minY) / cellSize) + 1 : 0;
    const cells = this.#cols * this.#rows;
    if (cells > MAX_CELLS) {
      throw new RangeError(`${cells} cells (${this.#cols}×${this.#rows}): use a larger cellSize`);
    }

    const starts = new Int32Array(cells + 1);
    for (const b of boxes) {
      this.#forCells(b.x, b.y, b.x + b.w, b.y + b.h, (c) => {
        starts[c + 1] = (starts[c + 1] as number) + 1;
      });
    }
    for (let c = 0; c < cells; c++)
      starts[c + 1] = (starts[c + 1] as number) + (starts[c] as number);
    const fill = starts.slice(0, cells);
    const items = new Int32Array(starts[cells] as number);
    boxes.forEach((b, i) => {
      this.#forCells(b.x, b.y, b.x + b.w, b.y + b.h, (c) => {
        const at = fill[c] as number;
        items[at] = i;
        fill[c] = at + 1;
      });
    });
    this.#starts = starts;
    this.#items = items;
    this.#seen = new Int32Array(boxes.length);
  }

  /** How many boxes the grid was built from. */
  get size(): number {
    return this.#count;
  }

  /**
   * Candidates for {@link segmentAabb} along the segment from (ox, oy) moving
   * by (dx, dy): every box it would report a hit for, ascending. The area is
   * grown by the rounding `segmentAabb` allows (its entry time is truncated
   * to Q16.16), so taking the earliest hit over these candidates gives the
   * same answer as taking it over every box.
   *
   * @param out - Reused to avoid allocating: cleared, filled and returned.
   */
  querySegment(ox: Fixed, oy: Fixed, dx: Fixed, dy: Fixed, out: number[] = []): number[] {
    const m = (Math.max(Math.abs(dx), Math.abs(dy)) >>> FX_SHIFT) + 1;
    return this.query(
      Math.min(ox, ox + dx) - m,
      Math.min(oy, oy + dy) - m,
      Math.max(ox, ox + dx) + m,
      Math.max(oy, oy + dy) + m,
      out,
    );
  }

  /**
   * Indices of the boxes that may touch the area [x0, x1] × [y0, y1] (edges
   * included), ascending and without repeats. Every box that overlaps the
   * area is returned; a few nearby ones may be too.
   *
   * @param out - Reused to avoid allocating: cleared, filled and returned.
   */
  query(x0: Fixed, y0: Fixed, x1: Fixed, y1: Fixed, out: number[] = []): number[] {
    out.length = 0;
    if (this.#count === 0) return out;
    if (this.#stamp === 0x7fffffff) {
      this.#seen.fill(0);
      this.#stamp = 0;
    }
    const stamp = ++this.#stamp;
    const seen = this.#seen;
    const items = this.#items;
    const starts = this.#starts;
    const size = this.cellSize;
    const cols = this.#cols;
    const c0 = Math.max(0, Math.floor((Math.min(x0, x1) - this.#originX) / size));
    const c1 = Math.min(cols - 1, Math.floor((Math.max(x0, x1) - this.#originX) / size));
    const r0 = Math.max(0, Math.floor((Math.min(y0, y1) - this.#originY) / size));
    const r1 = Math.min(this.#rows - 1, Math.floor((Math.max(y0, y1) - this.#originY) / size));
    for (let r = r0; r <= r1; r++) {
      for (let c = r * cols + c0, last = r * cols + c1; c <= last; c++) {
        const end = starts[c + 1] as number;
        for (let k = starts[c] as number; k < end; k++) {
          const i = items[k] as number;
          if (seen[i] !== stamp) {
            seen[i] = stamp;
            out.push(i);
          }
        }
      }
    }
    // One cell is already in order; several need merging.
    if (c0 !== c1 || r0 !== r1) out.sort(ascending);
    return out;
  }

  /** Calls `visit` with every cell index the area covers, clamped to the grid. */
  #forCells(x0: number, y0: number, x1: number, y1: number, visit: (cell: number) => void): void {
    const size = this.cellSize;
    const c0 = Math.max(0, Math.floor((x0 - this.#originX) / size));
    const c1 = Math.min(this.#cols - 1, Math.floor((x1 - this.#originX) / size));
    const r0 = Math.max(0, Math.floor((y0 - this.#originY) / size));
    const r1 = Math.min(this.#rows - 1, Math.floor((y1 - this.#originY) / size));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) visit(r * this.#cols + c);
    }
  }
}
