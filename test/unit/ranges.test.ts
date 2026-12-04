import { describe, expect, it } from 'vitest';
import {
  intersectRanges,
  intersects,
  normalizeRanges,
  rangeLength,
  subtractRange,
  subtractRanges,
  unionRanges,
} from '../../src/core/ranges';
import type { OffsetRange } from '../../src/core/types';

function range(start: number, end: number): OffsetRange {
  return { start, end };
}

describe('normalizeRanges', () => {
  it('drops empty and reversed ranges', () => {
    expect(
      normalizeRanges([range(1, 1), range(3, 2), range(0, 2)]),
    ).toEqual([range(0, 2)]);
  });

  it('sorts ranges by start then end', () => {
    expect(normalizeRanges([range(5, 8), range(1, 2), range(3, 4)])).toEqual([
      range(1, 2),
      range(3, 4),
      range(5, 8),
    ]);
  });

  it('merges overlapping ranges', () => {
    expect(normalizeRanges([range(0, 3), range(2, 5)])).toEqual([range(0, 5)]);
    expect(normalizeRanges([range(0, 10), range(2, 5)])).toEqual([range(0, 10)]);
  });

  it('merges adjacent ranges by default', () => {
    expect(normalizeRanges([range(0, 2), range(2, 5)])).toEqual([range(0, 5)]);
  });

  it('can keep adjacent ranges separate', () => {
    expect(normalizeRanges([range(0, 2), range(2, 5)], false)).toEqual([
      range(0, 2),
      range(2, 5),
    ]);
  });

  it('does not mutate its input', () => {
    const input = [range(2, 4), range(0, 2)];
    const copy = input.map((item) => ({ ...item }));
    normalizeRanges(input);
    expect(input).toEqual(copy);
  });
});

describe('unionRanges', () => {
  it('unions and normalizes multiple lists', () => {
    expect(
      unionRanges([range(0, 2), range(4, 6)], [range(1, 5), range(10, 12)]),
    ).toEqual([range(0, 6), range(10, 12)]);
  });

  it('handles empty input', () => {
    expect(unionRanges()).toEqual([]);
    expect(unionRanges([], [])).toEqual([]);
  });
});

describe('intersectRanges', () => {
  it('returns overlapping portions', () => {
    expect(intersectRanges([range(0, 5)], [range(3, 8)])).toEqual([
      range(3, 5),
    ]);
    expect(intersectRanges([range(0, 10)], [range(2, 4)])).toEqual([
      range(2, 4),
    ]);
  });

  it('returns nothing for disjoint or touching ranges', () => {
    expect(intersectRanges([range(0, 2)], [range(2, 4)])).toEqual([]);
    expect(intersectRanges([range(0, 2)], [range(3, 4)])).toEqual([]);
  });

  it('intersects multiple ranges', () => {
    expect(
      intersectRanges(
        [range(0, 4), range(6, 10)],
        [range(2, 7), range(9, 12)],
      ),
    ).toEqual([range(2, 4), range(6, 7), range(9, 10)]);
  });
});

describe('subtractRange', () => {
  const source = range(2, 8);

  it('returns the source when there is no intersection', () => {
    expect(subtractRange(source, range(0, 2))).toEqual([source]);
    expect(subtractRange(source, range(8, 10))).toEqual([source]);
  });

  it('splits around a middle cut', () => {
    expect(subtractRange(source, range(4, 6))).toEqual([
      range(2, 4),
      range(6, 8),
    ]);
  });

  it('keeps only the right or left piece', () => {
    expect(subtractRange(source, range(0, 4))).toEqual([range(4, 8)]);
    expect(subtractRange(source, range(6, 10))).toEqual([range(2, 6)]);
  });

  it('removes a fully covered range', () => {
    expect(subtractRange(source, range(0, 10))).toEqual([]);
    expect(subtractRange(source, range(2, 8))).toEqual([]);
  });
});

describe('subtractRanges', () => {
  it('removes multiple cuts', () => {
    expect(
      subtractRanges([range(0, 10)], [range(2, 4), range(6, 8)]),
    ).toEqual([range(0, 2), range(4, 6), range(8, 10)]);
  });

  it('normalizes overlapping cuts', () => {
    expect(
      subtractRanges([range(0, 10)], [range(2, 5), range(4, 7)]),
    ).toEqual([range(0, 2), range(7, 10)]);
  });

  it('returns normalized source ranges when there are no cuts', () => {
    expect(subtractRanges([range(4, 6), range(0, 2)], [])).toEqual([
      range(0, 2),
      range(4, 6),
    ]);
  });
});

describe('intersects', () => {
  it('detects overlap but not touching ranges', () => {
    expect(intersects(range(0, 2), range(1, 3))).toBe(true);
    expect(intersects(range(0, 2), range(2, 3))).toBe(false);
  });
});

describe('rangeLength', () => {
  it('returns the covered code units', () => {
    expect(rangeLength(range(2, 7))).toBe(5);
    expect(rangeLength(range(3, 3))).toBe(0);
    expect(rangeLength(range(4, 2))).toBe(0);
  });
});
