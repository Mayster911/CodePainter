import { comparePositions } from '../core/positions';
import {
  NONE_TAG,
  pairKey,
  type Perspective,
  type Project,
  type StoredRun,
  type Tag,
  type TagId,
  type TagPair,
} from '../core/types';
import { ProjectError } from './errors';
import { isUuidV4 } from './ids';
import type { RawProject, RawPerspective, RawRun } from './schema';

export interface NormalizeOptions {
  /** Compare file paths case-insensitively (Windows, macOS). */
  caseInsensitivePaths: boolean;
}

export interface NormalizeResult {
  project: Project;
  /** True when load-time repair changed the model and a save is needed. */
  changed: boolean;
}

export interface StoredRunNormalizeOptions {
  /**
   * Line length in code units, when the document text is available. This
   * enables the line-end to next-line-start adjacency rule. Without text,
   * only overlaps and same-line adjacency can be merged safely.
   */
  lineLength?: (line: number) => number | undefined;
}

const MAX_NAME_LENGTH = 80;
const COLOR_PATTERN = /^#[0-9A-F]{8}$/;

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareStoredRuns(a: StoredRun, b: StoredRun): number {
  return (
    comparePositions(a.start, b.start) ||
    comparePositions(a.end, b.end) ||
    compareStrings(a.tagId, b.tagId)
  );
}

function cloneRun(run: StoredRun): StoredRun {
  return {
    tagId: run.tagId,
    start: { ...run.start },
    end: { ...run.end },
  };
}

export function storedRunsEqual(
  a: readonly StoredRun[],
  b: readonly StoredRun[],
): boolean {
  return (
    a.length === b.length &&
    a.every((run, index) => {
      const other = b[index];
      return (
        other !== undefined &&
        run.tagId === other.tagId &&
        run.start.line === other.start.line &&
        run.start.column === other.start.column &&
        run.end.line === other.end.line &&
        run.end.column === other.end.column
      );
    })
  );
}

function canMergeStoredRuns(
  previous: StoredRun,
  next: StoredRun,
  options: StoredRunNormalizeOptions,
): boolean {
  // Inclusive positions: touching at the same code unit is an overlap.
  if (comparePositions(next.start, previous.end) <= 0) {
    return true;
  }

  if (
    next.start.line === previous.end.line &&
    next.start.column === previous.end.column + 1
  ) {
    return true;
  }

  if (next.start.line === previous.end.line + 1 && next.start.column === 1) {
    const length = options.lineLength?.(previous.end.line);
    // previous ends at the last character or at the line-break position, so
    // the only gap is the line break itself.
    return length !== undefined && previous.end.column >= length;
  }

  return false;
}

/**
 * Sort same-tag runs and merge overlapping or adjacent ones. The input is
 * never mutated. When line lengths are unavailable, cross-line adjacency is
 * left for the document-time normalizer.
 */
export function normalizeStoredRuns(
  runs: readonly StoredRun[],
  options: StoredRunNormalizeOptions = {},
): StoredRun[] {
  const byTag = new Map<TagId, StoredRun[]>();
  for (const run of runs) {
    const copy = cloneRun(run);
    const list = byTag.get(copy.tagId);
    if (list === undefined) {
      byTag.set(copy.tagId, [copy]);
    } else {
      list.push(copy);
    }
  }

  const result: StoredRun[] = [];
  for (const tagRuns of byTag.values()) {
    tagRuns.sort(compareStoredRuns);
    const merged: StoredRun[] = [];
    for (const run of tagRuns) {
      const previous = merged[merged.length - 1];
      if (
        previous !== undefined &&
        canMergeStoredRuns(previous, run, options)
      ) {
        if (comparePositions(run.end, previous.end) > 0) {
          previous.end = { ...run.end };
        }
      } else {
        merged.push(run);
      }
    }
    result.push(...merged);
  }

  result.sort(compareStoredRuns);
  return result;
}

/** Normalize a relative POSIX path and reject anything outside the root. */
export function normalizeRelativePath(path: string): string {
  const replaced = path.replace(/\\/g, '/');
  if (replaced.startsWith('/') || /^[A-Za-z]:/.test(replaced)) {
    throw new ProjectError(
      `File path "${path}" must be relative to the project root.`,
    );
  }

  const segments: string[] = [];
  for (const segment of replaced.split('/')) {
    if (segment === '' || segment === '.') {
      continue;
    }
    if (segment === '..') {
      if (segments.length === 0) {
        throw new ProjectError(
          `File path "${path}" escapes the project root.`,
        );
      }
      segments.pop();
      continue;
    }
    segments.push(segment);
  }

  if (segments.length === 0) {
    throw new ProjectError(`File path "${path}" is empty.`);
  }
  return segments.join('/');
}

function normalizeName(
  value: string,
  label: string,
  context: ProjectError['context'],
): string {
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_NAME_LENGTH) {
    throw new ProjectError(
      `${label} must be 1..${MAX_NAME_LENGTH} characters after trimming.`,
      context,
    );
  }
  return trimmed;
}

function normalizeColor(
  value: string,
  label: string,
  context: ProjectError['context'],
): string {
  const color = value.toUpperCase();
  if (!COLOR_PATTERN.test(color)) {
    throw new ProjectError(
      `${label} has invalid color "${value}"; expected #RRGGBBAA.`,
      context,
    );
  }
  return color;
}

function normalizeTagId(
  value: string,
  label: string,
  context: ProjectError['context'],
): string {
  const id = value.toLowerCase();
  if (!isUuidV4(id)) {
    throw new ProjectError(
      `${label} has invalid id "${value}"; expected a lowercase UUID v4.`,
      context,
    );
  }
  return id;
}

function formatRange(run: StoredRun): string {
  return `${run.start.line}:${run.start.column}-${run.end.line}:${run.end.column}`;
}

function validateOverlaps(
  runs: readonly StoredRun[],
  allowed: ReadonlySet<string>,
  perspectiveName: string,
  filePath: string,
): void {
  const sorted = [...runs].sort(compareStoredRuns);
  const active: StoredRun[] = [];
  for (const run of sorted) {
    for (let index = active.length - 1; index >= 0; index -= 1) {
      const other = active[index]!;
      if (comparePositions(other.end, run.start) < 0) {
        active.splice(index, 1);
      }
    }
    for (const other of active) {
      if (
        other.tagId !== run.tagId &&
        !allowed.has(pairKey(other.tagId, run.tagId))
      ) {
        throw new ProjectError(
          `Disallowed overlap between tags "${other.tagId}" and "${run.tagId}" in perspective "${perspectiveName}", file "${filePath}" at ${formatRange(run)}.`,
          { perspectiveName, file: filePath, range: formatRange(run) },
        );
      }
    }
    active.push(run);
  }
}

function normalizeRuns(
  rawRuns: readonly RawRun[],
  tagIds: ReadonlySet<TagId>,
  perspectiveName: string,
  filePath: string,
): { runs: StoredRun[]; changed: boolean } {
  let changed = false;
  const runs: StoredRun[] = [];

  for (const rawRun of rawRuns) {
    const tagId = rawRun.tag.toLowerCase();
    if (!tagIds.has(tagId) || tagId === NONE_TAG.id) {
      throw new ProjectError(
        `Run in perspective "${perspectiveName}", file "${filePath}" references unknown or reserved tag "${rawRun.tag}".`,
        { perspectiveName, file: filePath },
      );
    }
    if (
      comparePositions(rawRun.start, rawRun.end) > 0
    ) {
      throw new ProjectError(
        `Run in perspective "${perspectiveName}", file "${filePath}" has a reversed range ${rawRun.start.line}:${rawRun.start.column}-${rawRun.end.line}:${rawRun.end.column}.`,
        { perspectiveName, file: filePath },
      );
    }
    if (rawRun.tag !== tagId) {
      changed = true;
    }
    runs.push({
      tagId,
      start: { ...rawRun.start },
      end: { ...rawRun.end },
    });
  }

  const normalized = normalizeStoredRuns(runs);
  if (!storedRunsEqual(runs, normalized)) {
    changed = true;
  }
  return { runs: normalized, changed };
}

function normalizePerspective(
  raw: RawPerspective,
  perspectiveIds: Set<string>,
  perspectiveNames: Set<string>,
  caseInsensitivePaths: boolean,
): { perspective: Perspective; changed: boolean } {
  let changed = false;
  const rawId = raw.id;
  const id = rawId.toLowerCase();
  if (!isUuidV4(id)) {
    throw new ProjectError(
      `Perspective has invalid id "${rawId}"; expected a lowercase UUID v4.`,
    );
  }
  if (perspectiveIds.has(id)) {
    throw new ProjectError(`Duplicate perspective id "${id}".`);
  }
  perspectiveIds.add(id);
  if (id !== rawId) {
    changed = true;
  }

  const name = normalizeName(raw.name, 'Perspective name', { perspectiveId: id });
  if (name !== raw.name) {
    changed = true;
  }
  const nameKey = name.toLowerCase();
  if (perspectiveNames.has(nameKey)) {
    throw new ProjectError(
      `Duplicate perspective name "${name}" (names are case-insensitive).`,
      { perspectiveId: id, perspectiveName: name },
    );
  }
  perspectiveNames.add(nameKey);

  const context = { perspectiveId: id, perspectiveName: name };
  const persistedNone = raw.tags.some(
    (tag) => tag.id.toLowerCase() === NONE_TAG.id,
  );
  if (persistedNone) {
    // `none` is a static tag owned by the extension, so a project file must
    // never contain it. Drop any legacy entry and mark the file for rewrite.
    changed = true;
  }

  const tags: Tag[] = [{ ...NONE_TAG }];
  const tagIds = new Set<TagId>([NONE_TAG.id]);
  const meanings = new Set<string>([NONE_TAG.meaning.toLowerCase()]);

  for (const rawTag of raw.tags) {
    if (rawTag.id.toLowerCase() === NONE_TAG.id) {
      continue;
    }
    const tagId = normalizeTagId(rawTag.id, 'Tag', context);
    if (tagIds.has(tagId)) {
      throw new ProjectError(
        `Perspective "${name}" has duplicate tag id "${tagId}".`,
        context,
      );
    }
    tagIds.add(tagId);

    const meaning = normalizeName(rawTag.meaning, 'Tag meaning', context);
    const meaningKey = meaning.toLowerCase();
    if (meanings.has(meaningKey)) {
      throw new ProjectError(
        `Perspective "${name}" has duplicate tag meaning "${meaning}" (meanings are case-insensitive).`,
        context,
      );
    }
    meanings.add(meaningKey);

    const color = normalizeColor(rawTag.color, `Tag "${meaning}"`, context);
    if (
      tagId !== rawTag.id ||
      meaning !== rawTag.meaning ||
      color !== rawTag.color
    ) {
      changed = true;
    }
    tags.push({ id: tagId, meaning, color });
  }

  const allowed = new Set<string>();
  const pairs: TagPair[] = [];
  for (const [rawA, rawB] of raw['allowed-tag-overlaps']) {
    const a = rawA.toLowerCase();
    const b = rawB.toLowerCase();
    if (!tagIds.has(a) || !tagIds.has(b)) {
      throw new ProjectError(
        `Perspective "${name}" has an allowed overlap referencing an unknown tag: "${rawA}" and "${rawB}".`,
        context,
      );
    }
    if (a === NONE_TAG.id || b === NONE_TAG.id) {
      throw new ProjectError(
        `Perspective "${name}" cannot allow overlaps involving "none".`,
        context,
      );
    }
    if (a === b) {
      throw new ProjectError(
        `Perspective "${name}" has an allowed overlap pairing tag "${a}" with itself.`,
        context,
      );
    }
    const [first, second] = a < b ? [a, b] : [b, a];
    const key = pairKey(first, second);
    if (allowed.has(key)) {
      changed = true;
      continue;
    }
    allowed.add(key);
    pairs.push({ a: first, b: second });
    if (rawA !== first || rawB !== second) {
      changed = true;
    }
  }

  const pairsBeforeSort = pairs.map((pair) => ({ ...pair }));
  pairs.sort((left, right) => compareStrings(left.a, right.a) || compareStrings(left.b, right.b));
  if (
    pairs.length !== pairsBeforeSort.length ||
    pairs.some((pair, index) => {
      const before = pairsBeforeSort[index];
      return (
        before === undefined || before.a !== pair.a || before.b !== pair.b
      );
    })
  ) {
    changed = true;
  }

  const files = new Map<string, StoredRun[]>();
  const seenPaths = new Map<string, string>();
  for (const [rawPath, rawFile] of Object.entries(raw.files)) {
    const path = normalizeRelativePath(rawPath);
    if (path !== rawPath) {
      changed = true;
    }

    const pathKey = caseInsensitivePaths ? path.toLowerCase() : path;
    const previousPath = seenPaths.get(pathKey);
    if (previousPath !== undefined) {
      throw new ProjectError(
        `Perspective "${name}" has duplicate file paths "${previousPath}" and "${path}"${previousPath === path ? '' : ' that differ only by case'}.`,
        { ...context, file: path },
      );
    }
    seenPaths.set(pathKey, path);

    const normalizedRuns = normalizeRuns(rawFile.runs, tagIds, name, path);
    if (normalizedRuns.changed) {
      changed = true;
    }
    if (normalizedRuns.runs.length === 0) {
      changed = true;
      continue;
    }
    validateOverlaps(normalizedRuns.runs, allowed, name, path);
    files.set(path, normalizedRuns.runs);
  }

  const sortedFiles = [...files.entries()].sort(([left], [right]) =>
    compareStrings(left, right),
  );

  return {
    perspective: {
      id,
      name,
      tags,
      allowedTagOverlaps: pairs,
      files: new Map(sortedFiles),
    },
    changed,
  };
}

/**
 * Repair and validate a parsed project. Repairs are safe normalizations
 * (stripping a persisted `none`, colors, trimming, path separators, run
 * merging); structural violations throw a `ProjectError`.
 */
export function normalizeProject(
  raw: RawProject,
  options: NormalizeOptions,
): NormalizeResult {
  let changed = false;

  const extensions = [...new Set(raw['file-extensions'])];
  if (extensions.length !== raw['file-extensions'].length) {
    changed = true;
  }

  const perspectiveIds = new Set<string>();
  const perspectiveNames = new Set<string>();
  const perspectives: Perspective[] = [];
  for (const rawPerspective of raw.perspectives) {
    const result = normalizePerspective(
      rawPerspective,
      perspectiveIds,
      perspectiveNames,
      options.caseInsensitivePaths,
    );
    if (result.changed) {
      changed = true;
    }
    perspectives.push(result.perspective);
  }

  return {
    project: {
      version: 1,
      fileExtensions: extensions,
      perspectives,
    },
    changed,
  };
}
