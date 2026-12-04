import { mergeSameTagRuns } from './operations';
import {
  NONE_TAG,
  isValidOffsetRange,
  type OffsetRange,
  type OffsetRun,
  type Tag,
  type TagId,
  type TextSnapshot,
} from './types';

export type SpanSkipReason = 'invalid-bounds' | 'none-tag' | 'unknown-tag';

export interface SkippedRun {
  run: OffsetRun;
  reason: SpanSkipReason;
}

export interface SpanBuildResult {
  /** Ranges to render, keyed by tag and ordered by the perspective's tag order. */
  spans: Map<TagId, OffsetRange[]>;
  /** Runs that were ignored; callers log these. */
  skipped: SkippedRun[];
}

/**
 * Convert runtime runs into per-tag render ranges. Runs that are malformed,
 * out of bounds, use `none`, or reference an unknown tag are skipped.
 */
export function buildSpans(
  runs: readonly OffsetRun[],
  tags: readonly Tag[],
  snapshot: TextSnapshot,
): SpanBuildResult {
  const knownTags = new Set(tags.map((tag) => tag.id));
  const valid: OffsetRun[] = [];
  const skipped: SkippedRun[] = [];

  for (const run of runs) {
    if (!isValidOffsetRange(run, snapshot.text.length)) {
      skipped.push({ run: { ...run }, reason: 'invalid-bounds' });
    } else if (run.tagId === NONE_TAG.id) {
      skipped.push({ run: { ...run }, reason: 'none-tag' });
    } else if (!knownTags.has(run.tagId)) {
      skipped.push({ run: { ...run }, reason: 'unknown-tag' });
    } else {
      valid.push({ ...run });
    }
  }

  const merged = mergeSameTagRuns(valid, snapshot);
  const spans = new Map<TagId, OffsetRange[]>();

  for (const tag of tags) {
    if (tag.id === NONE_TAG.id) {
      continue;
    }
    const ranges = merged
      .filter((run) => run.tagId === tag.id)
      .map((run) => ({ start: run.start, end: run.end }));
    if (ranges.length > 0) {
      spans.set(tag.id, ranges);
    }
  }

  return { spans, skipped };
}
