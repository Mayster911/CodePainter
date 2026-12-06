import type { OffsetRun } from './types';

/**
 * A text change in the pre-change offset coordinate space. `[start, end)` is
 * the replaced range and `newLength` is the length of the inserted text.
 */
export interface OffsetContentChange {
  start: number;
  end: number;
  newLength: number;
}

/**
 * Map one run through a single content change. Returns null when the change
 * removes the whole run. This is the pure mapping from the frozen edit-tracking
 * contract.
 */
export function mapRunThroughChange(
  run: OffsetRun,
  change: OffsetContentChange,
): OffsetRun | null {
  const { start: a, end: b, newLength: n } = change;

  if (b === a) {
    // Pure insertion.
    if (a <= run.start) {
      // Insertion at or before the start shifts the run without extending it.
      return {
        tagId: run.tagId,
        start: run.start + n,
        end: run.end + n,
      };
    }
    if (run.start < a && a < run.end) {
      // Text typed inside the run is painted.
      return { tagId: run.tagId, start: run.start, end: run.end + n };
    }
    // Insertion at or after the end does not extend the run.
    return { ...run };
  }

  // Deletion or replacement.
  const delta = n - (b - a);
  if (b <= run.start) {
    return {
      tagId: run.tagId,
      start: run.start + delta,
      end: run.end + delta,
    };
  }
  if (a >= run.end) {
    return { ...run };
  }

  // The change overlaps the run. This paints replacement text and keeps the
  // surviving left/right pieces without extending on a mere boundary touch.
  const newStart = a <= run.start ? a : run.start;
  const newEnd = b >= run.end ? a + n : run.end + delta;
  if (newStart >= newEnd) {
    return null;
  }
  return { tagId: run.tagId, start: newStart, end: newEnd };
}

/**
 * Map every run through a set of non-overlapping content changes. Changes are
 * applied from last to first so earlier offsets remain valid.
 */
export function mapRunsThroughChanges(
  runs: readonly OffsetRun[],
  changes: readonly OffsetContentChange[],
): OffsetRun[] {
  const ordered = [...changes].sort(
    (left, right) => right.start - left.start || right.end - left.end,
  );

  let result = runs.map((run) => ({ ...run }));
  for (const change of ordered) {
    const next: OffsetRun[] = [];
    for (const run of result) {
      const mapped = mapRunThroughChange(run, change);
      if (mapped !== null) {
        next.push(mapped);
      }
    }
    result = next;
  }
  return result;
}

/**
 * Whether the changes replace the entire document. Such replacements are
 * treated as unsupported external reloads rather than mapped run-by-run.
 */
export function isWholeDocumentReplacement(
  changes: readonly OffsetContentChange[],
  oldTextLength: number,
): boolean {
  if (oldTextLength <= 0 || changes.length !== 1) {
    return false;
  }
  const change = changes[0];
  return (
    change !== undefined &&
    change.start === 0 &&
    change.end === oldTextLength
  );
}
