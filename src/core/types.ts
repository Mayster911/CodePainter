export type TagId = string;
export type PerspectiveId = string;
export type HexColor = string;

export interface Position {
  line: number;
  column: number;
}

export interface StoredRun {
  tagId: TagId;
  start: Position;
  end: Position;
}

export interface Tag {
  id: TagId;
  meaning: string;
  color: HexColor;
}

/**
 * Reserved tag for the eraser / transparent layer. It is always exclusive,
 * never stored in runs, and never editable.
 */
export const NONE_TAG: Tag = Object.freeze({
  id: 'none',
  meaning: 'No Tag',
  color: '#00000000',
});

export interface TagPair {
  a: TagId;
  b: TagId;
}

export interface Perspective {
  id: PerspectiveId;
  name: string;
  tags: Tag[];
  allowedTagOverlaps: TagPair[];
  files: Map<string, StoredRun[]>;
}

export interface Project {
  version: 1;
  fileExtensions: string[];
  perspectives: Perspective[];
}

export interface TextSnapshot {
  text: string;
  lineStarts: readonly number[];
  lineEnds: readonly number[];
  lineBreakLengths: readonly number[];
  lineCount: number;
}

export interface OffsetRun {
  tagId: TagId;
  start: number;
  end: number;
}

export interface OffsetRange {
  start: number;
  end: number;
}

/**
 * Whether `range` is a non-empty half-open offset range. When `textLength` is
 * provided, the end must also stay inside the document. `OffsetRun` is
 * structurally compatible, so callers can pass either form.
 */
export function isValidOffsetRange(
  range: OffsetRange,
  textLength?: number,
): boolean {
  return (
    Number.isInteger(range.start) &&
    Number.isInteger(range.end) &&
    range.start >= 0 &&
    range.start < range.end &&
    (textLength === undefined || range.end <= textLength)
  );
}

/** Key for an allowed-overlap lookup: `${a}\u0000${b}` with `a < b`. */
export type PairKey = string;

/** Build the canonical lookup key for an unordered tag pair. */
export function pairKey(a: TagId, b: TagId): PairKey {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

/**
 * Whether two tags may overlap. A tag always overlaps itself; every other
 * pair must be explicitly listed in the perspective's allowed overlaps.
 */
export function isPairAllowed(
  allowed: ReadonlySet<PairKey>,
  a: TagId,
  b: TagId,
): boolean {
  return a === b || allowed.has(pairKey(a, b));
}
