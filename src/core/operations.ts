import { normalizeRanges } from './ranges';
import {
  lineAtOffset,
  lineBreakLength,
  lineEnd,
} from './positions';
import type {
  OffsetRange,
  OffsetRun,
  PairKey,
  TagId,
  TextSnapshot,
} from './types';
import { NONE_TAG, isPairAllowed, isValidOffsetRange } from './types';

const WHITESPACE_ONLY = /^\s+$/u;

function compareRuns(a: OffsetRun, b: OffsetRun): number {
  return (
    a.start - b.start ||
    a.end - b.end ||
    (a.tagId < b.tagId ? -1 : a.tagId > b.tagId ? 1 : 0)
  );
}

/**
 * Normalize interactive selections: drop empty/out-of-bounds entries, clamp
 * the remainder to the document, sort, and merge overlapping ranges.
 */
function normalizeSelections(
  selections: readonly OffsetRange[],
  textLength: number,
): OffsetRange[] {
  const clamped: OffsetRange[] = [];
  for (const selection of selections) {
    if (
      !Number.isInteger(selection.start) ||
      !Number.isInteger(selection.end)
    ) {
      continue;
    }
    const start = Math.max(0, selection.start);
    const end = Math.min(textLength, selection.end);
    if (start < end) {
      clamped.push({ start, end });
    }
  }
  // Merge only overlapping selections. Adjacent selections are left separate
  // so that whitespace-inheritance rules stay per-selection (the normal/erase
  // results are identical either way, and same-tag runs merge afterwards).
  return normalizeRanges(clamped, false);
}

/**
 * Set of tags covering the code unit at `offset`. A run covers the half-open
 * interval `[start, end)`, so line breaks are included when a run covers them.
 */
export function tagsAtOffset(
  runs: readonly OffsetRun[],
  offset: number,
): Set<TagId> {
  const tags = new Set<TagId>();
  for (const run of runs) {
    if (run.start <= offset && offset < run.end) {
      tags.add(run.tagId);
    }
  }
  return tags;
}

function isLineBreakAdjacent(
  snapshot: TextSnapshot,
  end: number,
  start: number,
): boolean {
  if (end < 0 || end > snapshot.text.length || start <= end) {
    return false;
  }

  const line = lineAtOffset(snapshot, end);
  const breakLength = lineBreakLength(snapshot, line);
  return (
    breakLength > 0 &&
    end === lineEnd(snapshot, line) &&
    start === end + breakLength
  );
}

function canMergeSameTag(
  current: OffsetRun,
  next: OffsetRun,
  snapshot: TextSnapshot,
): boolean {
  return (
    next.start <= current.end ||
    isLineBreakAdjacent(snapshot, current.end, next.start)
  );
}

/**
 * Sort and merge runs of the same tag. Two runs merge when they overlap or
 * are strictly adjacent, and also across a single line break when the first
 * run ends at the break start and the second starts on the next line.
 */
export function mergeSameTagRuns(
  runs: readonly OffsetRun[],
  snapshot: TextSnapshot,
): OffsetRun[] {
  const byTag = new Map<TagId, OffsetRun[]>();
  for (const run of runs) {
    if (!isValidOffsetRange(run, snapshot.text.length)) {
      continue;
    }
    const group = byTag.get(run.tagId);
    if (group === undefined) {
      byTag.set(run.tagId, [{ ...run }]);
    } else {
      group.push({ ...run });
    }
  }

  const merged: OffsetRun[] = [];
  for (const group of byTag.values()) {
    group.sort((a, b) => a.start - b.start || a.end - b.end);

    let current: OffsetRun | undefined;
    for (const run of group) {
      if (current === undefined) {
        current = { ...run };
        continue;
      }

      if (canMergeSameTag(current, run, snapshot)) {
        if (run.end > current.end) {
          current.end = run.end;
        }
      } else {
        merged.push(current);
        current = { ...run };
      }
    }

    if (current !== undefined) {
      merged.push(current);
    }
  }

  return merged.sort(compareRuns);
}

function assertNoDisallowedOverlaps(
  runs: readonly OffsetRun[],
  allowed: ReadonlySet<PairKey>,
): void {
  for (let i = 0; i < runs.length; i += 1) {
    const first = runs[i];
    if (first === undefined) {
      continue;
    }
    for (let j = i + 1; j < runs.length; j += 1) {
      const second = runs[j];
      if (second === undefined || second.start >= first.end) {
        break;
      }
      if (
        first.tagId !== second.tagId &&
        !isPairAllowed(allowed, first.tagId, second.tagId)
      ) {
        throw new Error(
          `Disallowed overlap between tags "${first.tagId}" and "${second.tagId}" ` +
            `at offsets [${second.start}, ${Math.min(first.end, second.end)}).`,
        );
      }
    }
  }
}

/**
 * Drop invalid runs, merge same-tag runs, sort deterministically, and reject
 * disallowed cross-tag overlaps.
 */
export function normalizeOffsetRuns(
  runs: readonly OffsetRun[],
  snapshot: TextSnapshot,
  allowed: ReadonlySet<PairKey>,
): OffsetRun[] {
  const valid = runs.filter((run) =>
    isValidOffsetRange(run, snapshot.text.length),
  );
  const normalized = mergeSameTagRuns(valid, snapshot);
  assertNoDisallowedOverlaps(normalized, allowed);
  return normalized;
}

/**
 * Normalize like `normalizeOffsetRuns`, but drop runs that would create a
 * disallowed cross-tag overlap instead of throwing. Edit tracking uses this as
 * a defensive fallback when an edit moves previously separate runs together.
 */
export function normalizeOffsetRunsLenient(
  runs: readonly OffsetRun[],
  snapshot: TextSnapshot,
  allowed: ReadonlySet<PairKey>,
): OffsetRun[] {
  const valid = runs.filter((run) =>
    isValidOffsetRange(run, snapshot.text.length),
  );
  const merged = mergeSameTagRuns(valid, snapshot);

  const kept: OffsetRun[] = [];
  for (const run of merged) {
    let conflicts = false;
    for (const other of kept) {
      if (other.start >= run.end) {
        break;
      }
      if (other.end <= run.start) {
        continue;
      }
      if (
        other.tagId !== run.tagId &&
        !isPairAllowed(allowed, other.tagId, run.tagId)
      ) {
        conflicts = true;
        break;
      }
    }
    if (!conflicts) {
      kept.push(run);
    }
  }
  return kept;
}

function removeIntersection(
  runs: readonly OffsetRun[],
  range: OffsetRange,
): OffsetRun[] {
  const result: OffsetRun[] = [];
  for (const run of runs) {
    if (run.end <= range.start || run.start >= range.end) {
      result.push(run);
      continue;
    }
    if (run.start < range.start) {
      result.push({ tagId: run.tagId, start: run.start, end: range.start });
    }
    if (run.end > range.end) {
      result.push({ tagId: run.tagId, start: range.end, end: run.end });
    }
  }
  return result;
}

function applyNormalTag(
  runs: readonly OffsetRun[],
  range: OffsetRange,
  activeTagId: TagId,
  allowed: ReadonlySet<PairKey>,
): OffsetRun[] {
  const result: OffsetRun[] = [];
  for (const run of runs) {
    if (run.end <= range.start || run.start >= range.end) {
      result.push(run);
      continue;
    }
    if (
      run.tagId === activeTagId ||
      isPairAllowed(allowed, activeTagId, run.tagId)
    ) {
      result.push(run);
      continue;
    }
    if (run.start < range.start) {
      result.push({ tagId: run.tagId, start: run.start, end: range.start });
    }
    if (run.end > range.end) {
      result.push({ tagId: run.tagId, start: range.end, end: run.end });
    }
  }

  result.push({
    tagId: activeTagId,
    start: range.start,
    end: range.end,
  });
  return result;
}

/**
 * Apply one selection. Whitespace-only selections inherit the tags adjacent
 * to the selection instead of the active tag. `none` always erases.
 */
function applyOneSelection(
  runs: readonly OffsetRun[],
  range: OffsetRange,
  activeTagId: TagId,
  allowed: ReadonlySet<PairKey>,
  snapshot: TextSnapshot,
): OffsetRun[] {
  if (activeTagId === NONE_TAG.id) {
    return removeIntersection(runs, range);
  }

  const text = snapshot.text.slice(range.start, range.end);
  if (!WHITESPACE_ONLY.test(text)) {
    return applyNormalTag(runs, range, activeTagId, allowed);
  }

  let inherited: Set<TagId>;
  if (range.start > 0) {
    inherited = tagsAtOffset(runs, range.start - 1);
  } else if (range.end < snapshot.text.length) {
    inherited = tagsAtOffset(runs, range.end);
  } else {
    inherited = new Set([activeTagId]);
  }

  const result = removeIntersection(runs, range);
  for (const tagId of inherited) {
    result.push({ tagId, start: range.start, end: range.end });
  }
  return result;
}

/**
 * Apply the active tag to every non-empty selection and return a new,
 * normalized run list. The input runs and selections are never mutated.
 *
 * This is the single function used by both the live preview and commit paths.
 */
export function applyToSelections(
  runs: readonly OffsetRun[],
  selections: readonly OffsetRange[],
  activeTagId: TagId,
  allowed: ReadonlySet<PairKey>,
  snapshot: TextSnapshot,
): OffsetRun[] {
  const normalizedSelections = normalizeSelections(
    selections,
    snapshot.text.length,
  );

  let result: OffsetRun[] = runs.map((run) => ({ ...run }));
  for (const selection of normalizedSelections) {
    result = applyOneSelection(
      result,
      selection,
      activeTagId,
      allowed,
      snapshot,
    );
  }

  // Erasing can only remove coverage, so it cannot introduce a new overlap;
  // validating against the perspective's allowed pairs still guards the input.
  return normalizeOffsetRuns(result, snapshot, allowed);
}

/** Erase every selection, leaving the covered code units untagged. */
export function eraseSelections(
  runs: readonly OffsetRun[],
  selections: readonly OffsetRange[],
  allowed: ReadonlySet<PairKey>,
  snapshot: TextSnapshot,
): OffsetRun[] {
  return applyToSelections(runs, selections, NONE_TAG.id, allowed, snapshot);
}

/** Compare two run lists by content, ignoring their order. */
export function offsetRunsEqual(
  left: readonly OffsetRun[],
  right: readonly OffsetRun[],
): boolean {
  if (left.length !== right.length) {
    return false;
  }

  const a = [...left].sort(compareRuns);
  const b = [...right].sort(compareRuns);
  for (let i = 0; i < a.length; i += 1) {
    const first = a[i];
    const second = b[i];
    if (
      first === undefined ||
      second === undefined ||
      first.tagId !== second.tagId ||
      first.start !== second.start ||
      first.end !== second.end
    ) {
      return false;
    }
  }
  return true;
}
