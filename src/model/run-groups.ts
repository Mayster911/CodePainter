import {
  createTextSnapshot,
  storedRangeToOffsetRange,
} from '../core/positions';
import {
  NONE_TAG,
  type StoredRun,
  type Tag,
  type TextSnapshot,
} from '../core/types';

const MAX_PREVIEW_LENGTH = 80;

export interface RunPreview {
  stored: StoredRun;
  startOffset: number;
  endOffset: number;
  /** Stable `line:column–line:column` label using inclusive positions. */
  label: string;
  /** Single-line, trimmed and truncated text preview. */
  preview: string;
  /** Full run text, used for tooltips. */
  text: string;
}

export interface RunTagGroup {
  tag: Tag;
  runs: RunPreview[];
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

function truncate(value: string): string {
  if (value.length <= MAX_PREVIEW_LENGTH) {
    return value;
  }
  return `${value.slice(0, MAX_PREVIEW_LENGTH - 1)}…`;
}

function groupTag(
  tag: Tag,
  runs: readonly StoredRun[],
  text: string,
  snapshot: TextSnapshot,
): RunTagGroup | undefined {
  const previews: RunPreview[] = [];

  for (const run of runs) {
    if (run.tagId !== tag.id) {
      continue;
    }
    let range;
    try {
      range = storedRangeToOffsetRange(snapshot, run.start, run.end);
    } catch {
      // Out-of-bounds runs are dropped; the renderer logs them separately.
      continue;
    }
    const rawText = text.slice(range.start, range.end);
    previews.push({
      stored: run,
      startOffset: range.start,
      endOffset: range.end,
      label: `${run.start.line}:${run.start.column}–${run.end.line}:${run.end.column}`,
      preview: truncate(collapseWhitespace(rawText)),
      text: rawText,
    });
  }

  return previews.length === 0 ? undefined : { tag, runs: previews };
}

/**
 * Build the Runs tree model for one file: explicit tags in perspective order,
 * each with its runs. No Tag is never shown. Invalid runs are skipped.
 */
export function buildRunGroups(
  runs: readonly StoredRun[],
  tags: readonly Tag[],
  text: string,
): RunTagGroup[] {
  const snapshot = createTextSnapshot(text);
  const groups: RunTagGroup[] = [];
  for (const tag of tags) {
    if (tag.id === NONE_TAG.id) {
      continue;
    }
    const group = groupTag(tag, runs, text, snapshot);
    if (group !== undefined) {
      groups.push(group);
    }
  }
  return groups;
}
