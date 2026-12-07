import { computeUntaggedSpans } from '../core/complement';
import {
  mergeSameTagRuns,
  trimWhitespaceRange,
} from '../core/operations';
import {
  createTextSnapshot,
  offsetRangeToStoredRange,
  storedRunToOffsetRun,
} from '../core/positions';
import type { OffsetRun, StoredRun } from '../core/types';
import type { FindRunsResultState } from '../shared/messages';

const MAX_PREVIEW_LENGTH = 80;

export interface FindRunsFile {
  path: string;
  text: string;
  runs: readonly StoredRun[];
}

export function collapsePreview(value: string): string {
  const collapsed = value.replace(/\s+/gu, ' ').trim();
  return collapsed.length <= MAX_PREVIEW_LENGTH
    ? collapsed
    : `${collapsed.slice(0, MAX_PREVIEW_LENGTH - 1)}…`;
}

export interface NoTagResults {
  results: FindRunsResultState[];
  truncated: boolean;
}

/**
 * Build No Tag search results from file text and validated stored runs.
 * Whitespace-only gaps are ignored and leading/trailing whitespace is trimmed
 * from the reported untagged ranges.
 */
export function buildNoTagResults(
  files: readonly FindRunsFile[],
  maxResults: number,
): NoTagResults {
  const results: FindRunsResultState[] = [];

  for (const file of files) {
    if (file.text.length === 0) {
      continue;
    }

    const snapshot = createTextSnapshot(file.text);
    const offsetRuns: OffsetRun[] = [];
    for (const run of file.runs) {
      try {
        offsetRuns.push(storedRunToOffsetRun(snapshot, run));
      } catch {
        // Invalid stored runs are ignored, matching rendering behavior.
      }
    }

    const normalized = mergeSameTagRuns(offsetRuns, snapshot);
    const untagged = computeUntaggedSpans(normalized, snapshot);
    for (const span of untagged.spans) {
      const trimmed = trimWhitespaceRange(snapshot, span);
      if (trimmed === undefined) {
        continue;
      }

      const stored = offsetRangeToStoredRange(snapshot, trimmed);
      const label = `${stored.start.line}:${stored.start.column}–${stored.end.line}:${stored.end.column}`;
      results.push({
        id: `none:${file.path}:${label}`,
        path: file.path,
        start: stored.start,
        end: stored.end,
        label,
        tagId: null,
        tagMeaning: 'No Tag',
        preview: collapsePreview(
          snapshot.text.slice(trimmed.start, trimmed.end),
        ),
      });

      if (results.length >= maxResults) {
        return { results, truncated: true };
      }
    }
  }

  return { results, truncated: false };
}
