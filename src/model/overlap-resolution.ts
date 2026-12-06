import { comparePositions } from '../core/positions';
import type { StoredRun } from '../core/types';
import { normalizeStoredRuns } from './normalize';

/** Inclusive stored ranges overlap when they share at least one code unit. */
export function runsOverlap(a: StoredRun, b: StoredRun): boolean {
  return (
    comparePositions(a.start, b.end) <= 0 &&
    comparePositions(b.start, a.end) <= 0
  );
}

/**
 * File paths where at least one run of `a` overlaps a run of `b`.
 * Returned sorted for stable messaging.
 */
export function findOverlapFiles(
  files: ReadonlyMap<string, readonly StoredRun[]>,
  a: string,
  b: string,
): string[] {
  const paths: string[] = [];
  for (const [path, runs] of files) {
    const first = runs.filter((run) => run.tagId === a);
    const second = runs.filter((run) => run.tagId === b);
    if (
      first.some((left) => second.some((right) => runsOverlap(left, right)))
    ) {
      paths.push(path);
    }
  }
  return paths.sort((left, right) => (left < right ? -1 : 1));
}

/**
 * Resolve overlaps by keeping `keepTagId` and deleting every run of
 * `removeTagId` that overlaps a kept run. Runs outside the overlaps survive.
 */
export function keepOnlyTagInOverlaps(
  files: ReadonlyMap<string, readonly StoredRun[]>,
  keepTagId: string,
  removeTagId: string,
): Map<string, StoredRun[]> {
  const result = new Map<string, StoredRun[]>();

  for (const [path, runs] of files) {
    const kept = runs.filter((run) => run.tagId === keepTagId);
    const remaining = runs.filter(
      (run) =>
        run.tagId !== removeTagId ||
        !kept.some((other) => runsOverlap(run, other)),
    );
    if (remaining.length > 0) {
      result.set(path, normalizeStoredRuns(remaining));
    }
  }

  return result;
}
