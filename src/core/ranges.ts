import { isValidOffsetRange, type OffsetRange } from './types';

function compareRanges(a: OffsetRange, b: OffsetRange): number {
  return a.start - b.start || a.end - b.end;
}

/**
 * Copy, sort, and merge ranges. Empty, reversed, and negative ranges are
 * dropped. Overlapping ranges always merge; strictly adjacent ranges merge
 * when `mergeAdjacent` is true.
 */
export function normalizeRanges(
  ranges: readonly OffsetRange[],
  mergeAdjacent = true,
): OffsetRange[] {
  const sorted = ranges
    .filter((range) => isValidOffsetRange(range))
    .map((range) => ({ start: range.start, end: range.end }))
    .sort(compareRanges);

  const result: OffsetRange[] = [];
  for (const range of sorted) {
    const last = result[result.length - 1];
    if (
      last !== undefined &&
      (range.start < last.end ||
        (mergeAdjacent && range.start === last.end))
    ) {
      if (range.end > last.end) {
        last.end = range.end;
      }
    } else {
      result.push(range);
    }
  }
  return result;
}

/** Union of any number of range lists. */
export function unionRanges(
  ...rangeLists: ReadonlyArray<readonly OffsetRange[]>
): OffsetRange[] {
  return normalizeRanges(rangeLists.flat());
}

/** Intersection of two normalized or unnormalized range lists. */
export function intersectRanges(
  left: readonly OffsetRange[],
  right: readonly OffsetRange[],
): OffsetRange[] {
  const a = normalizeRanges(left);
  const b = normalizeRanges(right);
  const result: OffsetRange[] = [];

  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const first = a[i];
    const second = b[j];
    if (first === undefined || second === undefined) {
      break;
    }

    const start = Math.max(first.start, second.start);
    const end = Math.min(first.end, second.end);
    if (start < end) {
      result.push({ start, end });
    }

    if (first.end < second.end) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return result;
}

/** Remove `cut` from a single range, returning zero, one, or two pieces. */
export function subtractRange(
  range: OffsetRange,
  cut: OffsetRange,
): OffsetRange[] {
  if (cut.end <= range.start || cut.start >= range.end) {
    return [{ start: range.start, end: range.end }];
  }

  const pieces: OffsetRange[] = [];
  if (range.start < cut.start) {
    pieces.push({ start: range.start, end: Math.min(range.end, cut.start) });
  }
  if (cut.end < range.end) {
    pieces.push({ start: Math.max(range.start, cut.end), end: range.end });
  }
  return pieces;
}

/** Remove every cut from every range. */
export function subtractRanges(
  ranges: readonly OffsetRange[],
  cuts: readonly OffsetRange[],
): OffsetRange[] {
  let remaining = normalizeRanges(ranges);
  for (const cut of normalizeRanges(cuts)) {
    remaining = remaining.flatMap((range) => subtractRange(range, cut));
  }
  return remaining;
}

/** Whether two ranges share at least one code unit. */
export function intersects(a: OffsetRange, b: OffsetRange): boolean {
  return a.start < b.end && b.start < a.end;
}

/** Number of code units covered by a range. */
export function rangeLength(range: OffsetRange): number {
  return Math.max(0, range.end - range.start);
}
