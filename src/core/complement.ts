import { normalizeRanges } from './ranges';
import {
  isValidOffsetRange,
  type OffsetRange,
  type OffsetRun,
  type TextSnapshot,
} from './types';

export interface UntaggedSpans {
  /** Non-empty gaps in `[0, text.length)` not covered by any valid run. */
  spans: OffsetRange[];
  /** Runs that were ignored because their bounds were invalid. */
  invalidRuns: OffsetRun[];
}

/**
 * Compute the complement of the union of all run offsets over the document.
 * Runs of every tag contribute to the covered area; invalid runs are ignored
 * and returned so the caller can report them.
 */
export function computeUntaggedSpans(
  runs: readonly OffsetRun[],
  snapshot: TextSnapshot,
): UntaggedSpans {
  const textLength = snapshot.text.length;
  const covered: OffsetRange[] = [];
  const invalidRuns: OffsetRun[] = [];

  for (const run of runs) {
    if (isValidOffsetRange(run, textLength)) {
      covered.push({ start: run.start, end: run.end });
    } else {
      invalidRuns.push({ ...run });
    }
  }

  const merged = normalizeRanges(covered);
  const spans: OffsetRange[] = [];
  let cursor = 0;

  for (const range of merged) {
    if (range.start > cursor) {
      spans.push({ start: cursor, end: range.start });
    }
    if (range.end > cursor) {
      cursor = range.end;
    }
  }

  if (cursor < textLength) {
    spans.push({ start: cursor, end: textLength });
  }

  return { spans, invalidRuns };
}
