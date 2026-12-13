import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FrameBuffer } from './frame-buffer.js';

describe('FrameBuffer', () => {
  it('rejects invalid capacities and frames', () => {
    expect(() => new FrameBuffer(0)).toThrow(RangeError);
    expect(() => new FrameBuffer(1.5)).toThrow(RangeError);
    expect(() => new FrameBuffer<number>(4).set(-1, 0)).toThrow(RangeError);
  });

  it('returns undefined for frames never written or negative', () => {
    const b = new FrameBuffer<string>(4);
    expect(b.get(0)).toBeUndefined();
    expect(b.get(-3)).toBeUndefined();
    expect(b.has(-3)).toBe(false);
  });

  it('keeps exactly the last `capacity` frames of a sequential stream', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 64 }),
        fc.integer({ min: 0, max: 500 }),
        (capacity, written) => {
          const b = new FrameBuffer<number>(capacity);
          for (let f = 0; f < written; f++) b.set(f, f * 10);
          for (let f = 0; f < written; f++) {
            const retained = f >= written - capacity;
            expect(b.has(f)).toBe(retained);
            expect(b.get(f)).toBe(retained ? f * 10 : undefined);
          }
        },
      ),
    );
  });
});
