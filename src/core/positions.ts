import {
  isValidOffsetRange,
  type OffsetRange,
  type OffsetRun,
  type Position,
  type StoredRun,
  type TextSnapshot,
} from './types';

const CR = 13;
const LF = 10;

function valueAt(values: readonly number[], index: number): number {
  const value = values[index];
  if (value === undefined) {
    throw new RangeError(`Index ${index} is outside the snapshot.`);
  }
  return value;
}

/**
 * Build the line index for `text`. Line separators are `\n`, `\r\n`, and `\r`.
 * An empty document still has one empty line.
 */
export function createTextSnapshot(text: string): TextSnapshot {
  const lineStarts: number[] = [0];
  const lineEnds: number[] = [];
  const lineBreakLengths: number[] = [];

  let offset = 0;
  while (offset < text.length) {
    const code = text.charCodeAt(offset);
    if (code === CR) {
      lineEnds.push(offset);
      if (text.charCodeAt(offset + 1) === LF) {
        lineBreakLengths.push(2);
        offset += 2;
      } else {
        lineBreakLengths.push(1);
        offset += 1;
      }
      lineStarts.push(offset);
    } else if (code === LF) {
      lineEnds.push(offset);
      lineBreakLengths.push(1);
      offset += 1;
      lineStarts.push(offset);
    } else {
      offset += 1;
    }
  }

  lineEnds.push(text.length);
  lineBreakLengths.push(0);

  return {
    text,
    lineStarts,
    lineEnds,
    lineBreakLengths,
    lineCount: lineStarts.length,
  };
}

function assertLine(snapshot: TextSnapshot, line: number): void {
  if (!Number.isInteger(line) || line < 1 || line > snapshot.lineCount) {
    throw new RangeError(
      `Line ${line} is outside 1..${snapshot.lineCount}.`,
    );
  }
}

/** Compare two model positions in document order. */
export function comparePositions(a: Position, b: Position): number {
  return a.line - b.line || a.column - b.column;
}

/** Whether two model positions address the same code unit. */
export function positionsEqual(a: Position, b: Position): boolean {
  return a.line === b.line && a.column === b.column;
}

/** 0-based offset of the first code unit of 1-based `line`. */
export function lineStart(snapshot: TextSnapshot, line: number): number {
  assertLine(snapshot, line);
  return valueAt(snapshot.lineStarts, line - 1);
}

/**
 * 0-based offset of the line break that ends 1-based `line`, or
 * `text.length` for the final line.
 */
export function lineEnd(snapshot: TextSnapshot, line: number): number {
  assertLine(snapshot, line);
  return valueAt(snapshot.lineEnds, line - 1);
}

/** Number of UTF-16 code units on 1-based `line`, excluding its break. */
export function lineLength(snapshot: TextSnapshot, line: number): number {
  return lineEnd(snapshot, line) - lineStart(snapshot, line);
}

/** Length of the line break ending 1-based `line`: 0, 1, or 2. */
export function lineBreakLength(snapshot: TextSnapshot, line: number): number {
  assertLine(snapshot, line);
  return valueAt(snapshot.lineBreakLengths, line - 1);
}

/**
 * 1-based line containing `offset`. `offset === text.length` belongs to the
 * final line, and an offset at a line break belongs to the line it ends.
 */
export function lineAtOffset(snapshot: TextSnapshot, offset: number): number {
  if (!Number.isInteger(offset) || offset < 0 || offset > snapshot.text.length) {
    throw new RangeError(
      `Offset ${offset} is outside 0..${snapshot.text.length}.`,
    );
  }

  let low = 0;
  let high = snapshot.lineCount - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (valueAt(snapshot.lineStarts, middle) <= offset) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low + 1;
}

/**
 * Convert a 1-based, end-inclusive model position to a 0-based character or
 * line-break offset.
 */
export function positionToOffset(
  snapshot: TextSnapshot,
  position: Position,
): number {
  const start = lineStart(snapshot, position.line);
  const length = lineLength(snapshot, position.line);
  if (
    !Number.isInteger(position.column) ||
    position.column < 1 ||
    position.column > length + 1
  ) {
    throw new RangeError(
      `Column ${position.column} is outside 1..${length + 1} on line ${position.line}.`,
    );
  }

  if (position.column <= length) {
    return start + position.column - 1;
  }

  const breakLength = lineBreakLength(snapshot, position.line);
  if (breakLength === 0) {
    throw new RangeError(
      `Line ${position.line} has no line break at column ${position.column}.`,
    );
  }
  return start + length;
}

/**
 * Number of code units covered by an end-inclusive position: 1 for a regular
 * character, or the break length (1 or 2) for a line-break position.
 */
export function unitLengthAtPosition(
  snapshot: TextSnapshot,
  position: Position,
): number {
  const length = lineLength(snapshot, position.line);
  if (
    !Number.isInteger(position.column) ||
    position.column < 1 ||
    position.column > length + 1
  ) {
    throw new RangeError(
      `Column ${position.column} is outside 1..${length + 1} on line ${position.line}.`,
    );
  }

  if (position.column <= length) {
    return 1;
  }

  const breakLength = lineBreakLength(snapshot, position.line);
  if (breakLength === 0) {
    throw new RangeError(
      `Line ${position.line} has no line break at column ${position.column}.`,
    );
  }
  return breakLength;
}

/** Convert an end-inclusive position to an exclusive end offset. */
export function positionToEndOffset(
  snapshot: TextSnapshot,
  position: Position,
): number {
  return (
    positionToOffset(snapshot, position) +
    unitLengthAtPosition(snapshot, position)
  );
}

/**
 * Convert the start of a code unit at `offset` to a model position. Offsets
 * strictly inside a CRLF pair are clamped to the pair's start.
 */
export function offsetToPosition(
  snapshot: TextSnapshot,
  offset: number,
): Position {
  if (
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset >= snapshot.text.length
  ) {
    throw new RangeError(
      `Offset ${offset} does not address a code unit in 0..${snapshot.text.length}.`,
    );
  }

  const line = lineAtOffset(snapshot, offset);
  const start = lineStart(snapshot, line);
  const end = lineEnd(snapshot, line);
  const length = end - start;

  if (offset < end) {
    return { line, column: offset - start + 1 };
  }

  // At or inside the line break: both map to the break's start position.
  return { line, column: length + 1 };
}

/**
 * Convert the exclusive end of a non-empty offset range to the inclusive
 * model position of its final code unit.
 */
export function offsetToInclusiveEndPosition(
  snapshot: TextSnapshot,
  endOffset: number,
): Position {
  if (
    !Number.isInteger(endOffset) ||
    endOffset < 1 ||
    endOffset > snapshot.text.length
  ) {
    throw new RangeError(
      `End offset ${endOffset} is outside 1..${snapshot.text.length}.`,
    );
  }
  return offsetToPosition(snapshot, endOffset - 1);
}

/** Convert a non-empty half-open offset range to an inclusive model range. */
export function offsetRangeToStoredRange(
  snapshot: TextSnapshot,
  range: OffsetRange,
): { start: Position; end: Position } {
  if (!isValidOffsetRange(range, snapshot.text.length)) {
    throw new RangeError(
      `Offset range [${range.start}, ${range.end}) is not a non-empty range inside the document.`,
    );
  }

  return {
    start: offsetToPosition(snapshot, range.start),
    end: offsetToInclusiveEndPosition(snapshot, range.end),
  };
}

/** Convert an inclusive model range to a non-empty half-open offset range. */
export function storedRangeToOffsetRange(
  snapshot: TextSnapshot,
  start: Position,
  end: Position,
): OffsetRange {
  const startOffset = positionToOffset(snapshot, start);
  const endOffset = positionToEndOffset(snapshot, end);
  if (startOffset >= endOffset) {
    throw new RangeError('A stored range must not be empty or reversed.');
  }
  return { start: startOffset, end: endOffset };
}

/** Convert a persisted run to the runtime offset form. */
export function storedRunToOffsetRun(
  snapshot: TextSnapshot,
  run: StoredRun,
): OffsetRun {
  const range = storedRangeToOffsetRange(snapshot, run.start, run.end);
  return { tagId: run.tagId, start: range.start, end: range.end };
}

/** Convert a runtime offset run to the persisted inclusive form. */
export function offsetRunToStoredRun(
  snapshot: TextSnapshot,
  run: OffsetRun,
): StoredRun {
  const range = offsetRangeToStoredRange(snapshot, run);
  return { tagId: run.tagId, start: range.start, end: range.end };
}

export function storedRunsToOffsetRuns(
  snapshot: TextSnapshot,
  runs: readonly StoredRun[],
): OffsetRun[] {
  return runs.map((run) => storedRunToOffsetRun(snapshot, run));
}

export function offsetRunsToStoredRuns(
  snapshot: TextSnapshot,
  runs: readonly OffsetRun[],
): StoredRun[] {
  return runs.map((run) => offsetRunToStoredRun(snapshot, run));
}
