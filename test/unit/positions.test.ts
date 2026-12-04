import { describe, expect, it } from 'vitest';
import {
  createTextSnapshot,
  lineAtOffset,
  lineBreakLength,
  lineEnd,
  lineLength,
  lineStart,
  offsetRangeToStoredRange,
  offsetRunToStoredRun,
  offsetToInclusiveEndPosition,
  offsetToPosition,
  positionToEndOffset,
  positionToOffset,
  storedRangeToOffsetRange,
  storedRunToOffsetRun,
  unitLengthAtPosition,
} from '../../src/core/positions';

function position(line: number, column: number) {
  return { line, column };
}

describe('createTextSnapshot', () => {
  it('indexes an empty document as one empty line', () => {
    const snapshot = createTextSnapshot('');
    expect(snapshot.lineCount).toBe(1);
    expect(snapshot.lineStarts).toEqual([0]);
    expect(snapshot.lineEnds).toEqual([0]);
    expect(snapshot.lineBreakLengths).toEqual([0]);
  });

  it('indexes LF line endings', () => {
    const snapshot = createTextSnapshot('a\nbb\nccc');
    expect(snapshot.lineCount).toBe(3);
    expect(snapshot.lineStarts).toEqual([0, 2, 5]);
    expect(snapshot.lineEnds).toEqual([1, 4, 8]);
    expect(snapshot.lineBreakLengths).toEqual([1, 1, 0]);
  });

  it('indexes CRLF line endings', () => {
    const snapshot = createTextSnapshot('a\r\nbb\r\n');
    expect(snapshot.lineCount).toBe(3);
    expect(snapshot.lineStarts).toEqual([0, 3, 7]);
    expect(snapshot.lineEnds).toEqual([1, 5, 7]);
    expect(snapshot.lineBreakLengths).toEqual([2, 2, 0]);
  });

  it('indexes CR-only line endings', () => {
    const snapshot = createTextSnapshot('a\rb\r');
    expect(snapshot.lineCount).toBe(3);
    expect(snapshot.lineStarts).toEqual([0, 2, 4]);
    expect(snapshot.lineEnds).toEqual([1, 3, 4]);
    expect(snapshot.lineBreakLengths).toEqual([1, 1, 0]);
  });

  it('indexes mixed line endings', () => {
    const snapshot = createTextSnapshot('a\r\nb\rc\nd');
    expect(snapshot.lineStarts).toEqual([0, 3, 5, 7]);
    expect(snapshot.lineEnds).toEqual([1, 4, 6, 8]);
    expect(snapshot.lineBreakLengths).toEqual([2, 1, 1, 0]);
  });

  it('adds an empty final line for a trailing newline', () => {
    const snapshot = createTextSnapshot('abc\n');
    expect(snapshot.lineCount).toBe(2);
    expect(snapshot.lineStarts).toEqual([0, 4]);
    expect(snapshot.lineEnds).toEqual([3, 4]);
    expect(snapshot.lineBreakLengths).toEqual([1, 0]);
  });
});

describe('line helpers', () => {
  const snapshot = createTextSnapshot('a\nbb\nccc');

  it('reports starts, ends, lengths, and break lengths', () => {
    expect(lineStart(snapshot, 1)).toBe(0);
    expect(lineEnd(snapshot, 1)).toBe(1);
    expect(lineLength(snapshot, 1)).toBe(1);
    expect(lineBreakLength(snapshot, 1)).toBe(1);

    expect(lineStart(snapshot, 3)).toBe(5);
    expect(lineEnd(snapshot, 3)).toBe(8);
    expect(lineLength(snapshot, 3)).toBe(3);
    expect(lineBreakLength(snapshot, 3)).toBe(0);
  });

  it('rejects out-of-range lines', () => {
    expect(() => lineStart(snapshot, 0)).toThrow(RangeError);
    expect(() => lineEnd(snapshot, 4)).toThrow(RangeError);
  });

  it('finds the line containing an offset', () => {
    expect(() => lineAtOffset(snapshot, -1)).toThrow(RangeError);
    expect(lineAtOffset(snapshot, 0)).toBe(1);
    expect(lineAtOffset(snapshot, 1)).toBe(1);
    expect(lineAtOffset(snapshot, 2)).toBe(2);
    expect(lineAtOffset(snapshot, 4)).toBe(2);
    expect(lineAtOffset(snapshot, 5)).toBe(3);
    expect(lineAtOffset(snapshot, 8)).toBe(3);
    expect(() => lineAtOffset(snapshot, 9)).toThrow(RangeError);
  });
});

describe('positionToOffset', () => {
  it('maps character positions on LF text', () => {
    const snapshot = createTextSnapshot('abc\ndef');
    expect(positionToOffset(snapshot, position(1, 1))).toBe(0);
    expect(positionToOffset(snapshot, position(1, 3))).toBe(2);
    expect(positionToOffset(snapshot, position(2, 1))).toBe(4);
    expect(positionToOffset(snapshot, position(2, 3))).toBe(6);
  });

  it('maps a column after the last character to the line break', () => {
    const lf = createTextSnapshot('abc\ndef');
    expect(positionToOffset(lf, position(1, 4))).toBe(3);

    const crlf = createTextSnapshot('abc\r\ndef');
    expect(positionToOffset(crlf, position(1, 4))).toBe(3);
    expect(positionToOffset(crlf, position(2, 1))).toBe(5);

    const cr = createTextSnapshot('abc\rdef');
    expect(positionToOffset(cr, position(1, 4))).toBe(3);
    expect(positionToOffset(cr, position(2, 1))).toBe(4);
  });

  it('rejects a column after the final line without a break', () => {
    const snapshot = createTextSnapshot('abc');
    expect(positionToOffset(snapshot, position(1, 3))).toBe(2);
    expect(() => positionToOffset(snapshot, position(1, 4))).toThrow(RangeError);
  });

  it('rejects empty text and invalid columns', () => {
    const empty = createTextSnapshot('');
    expect(() => positionToOffset(empty, position(1, 1))).toThrow(RangeError);

    const snapshot = createTextSnapshot('abc');
    expect(() => positionToOffset(snapshot, position(1, 0))).toThrow(RangeError);
    expect(() => positionToOffset(snapshot, position(2, 1))).toThrow(RangeError);
  });

  it('addresses the newline of an empty middle line', () => {
    const snapshot = createTextSnapshot('a\n\nb');
    expect(positionToOffset(snapshot, position(2, 1))).toBe(2);
  });

  it('treats surrogate pairs as two UTF-16 columns', () => {
    const snapshot = createTextSnapshot('a😀b');
    expect(positionToOffset(snapshot, position(1, 2))).toBe(1);
    expect(positionToOffset(snapshot, position(1, 3))).toBe(2);
    expect(positionToOffset(snapshot, position(1, 4))).toBe(3);
  });
});

describe('unitLengthAtPosition', () => {
  it('reports one unit for characters and break length for line breaks', () => {
    const lf = createTextSnapshot('a\nb');
    expect(unitLengthAtPosition(lf, position(1, 1))).toBe(1);
    expect(unitLengthAtPosition(lf, position(1, 2))).toBe(1);

    const crlf = createTextSnapshot('a\r\nb');
    expect(unitLengthAtPosition(crlf, position(1, 2))).toBe(2);
  });

  it('rejects positions on a missing line break', () => {
    const snapshot = createTextSnapshot('abc');
    expect(() => unitLengthAtPosition(snapshot, position(1, 4))).toThrow(
      RangeError,
    );
  });
});

describe('positionToEndOffset', () => {
  it('returns an exclusive end offset', () => {
    const lf = createTextSnapshot('abc\ndef');
    expect(positionToEndOffset(lf, position(1, 3))).toBe(3);
    expect(positionToEndOffset(lf, position(1, 4))).toBe(4);

    const crlf = createTextSnapshot('abc\r\ndef');
    expect(positionToEndOffset(crlf, position(1, 4))).toBe(5);
  });
});

describe('offsetToPosition', () => {
  it('maps offsets on LF text', () => {
    const snapshot = createTextSnapshot('abc\ndef');
    expect(offsetToPosition(snapshot, 0)).toEqual(position(1, 1));
    expect(offsetToPosition(snapshot, 2)).toEqual(position(1, 3));
    expect(offsetToPosition(snapshot, 3)).toEqual(position(1, 4));
    expect(offsetToPosition(snapshot, 4)).toEqual(position(2, 1));
    expect(offsetToPosition(snapshot, 6)).toEqual(position(2, 3));
  });

  it('clamps offsets inside a CRLF pair to its start', () => {
    const snapshot = createTextSnapshot('abc\r\ndef');
    expect(offsetToPosition(snapshot, 3)).toEqual(position(1, 4));
    expect(offsetToPosition(snapshot, 4)).toEqual(position(1, 4));
    expect(offsetToPosition(snapshot, 5)).toEqual(position(2, 1));
  });

  it('maps offsets on CR-only text', () => {
    const snapshot = createTextSnapshot('abc\rdef');
    expect(offsetToPosition(snapshot, 3)).toEqual(position(1, 4));
    expect(offsetToPosition(snapshot, 4)).toEqual(position(2, 1));
    expect(offsetToPosition(snapshot, 6)).toEqual(position(2, 3));
  });

  it('rejects the start of a trailing empty line', () => {
    const snapshot = createTextSnapshot('abc\n');
    expect(() => offsetToPosition(snapshot, 4)).toThrow(RangeError);
  });

  it('rejects offsets without a code unit', () => {
    expect(() => offsetToPosition(createTextSnapshot('abc'), 3)).toThrow(
      RangeError,
    );
    expect(() => offsetToPosition(createTextSnapshot(''), 0)).toThrow(
      RangeError,
    );
  });
});

describe('offsetToInclusiveEndPosition', () => {
  it('maps the final covered unit back to an inclusive position', () => {
    const snapshot = createTextSnapshot('abc\ndef');
    expect(offsetToInclusiveEndPosition(snapshot, 1)).toEqual(position(1, 1));
    expect(offsetToInclusiveEndPosition(snapshot, 3)).toEqual(position(1, 3));
    expect(offsetToInclusiveEndPosition(snapshot, 4)).toEqual(position(1, 4));
    expect(offsetToInclusiveEndPosition(snapshot, 5)).toEqual(position(2, 1));
  });

  it('maps a CRLF end offset to the break position', () => {
    const snapshot = createTextSnapshot('abc\r\ndef');
    expect(offsetToInclusiveEndPosition(snapshot, 5)).toEqual(position(1, 4));
    expect(offsetToInclusiveEndPosition(snapshot, 6)).toEqual(position(2, 1));
  });

  it('rejects an empty range', () => {
    const snapshot = createTextSnapshot('abc');
    expect(() => offsetToInclusiveEndPosition(snapshot, 0)).toThrow(RangeError);
  });
});

describe('range conversions', () => {
  it('round-trips a character range', () => {
    const snapshot = createTextSnapshot('abc\ndef');
    const range = storedRangeToOffsetRange(
      snapshot,
      position(1, 2),
      position(1, 3),
    );
    expect(range).toEqual({ start: 1, end: 3 });
    expect(offsetRangeToStoredRange(snapshot, range)).toEqual({
      start: position(1, 2),
      end: position(1, 3),
    });
  });

  it('round-trips a line-break range in LF text', () => {
    const snapshot = createTextSnapshot('abc\ndef');
    const range = storedRangeToOffsetRange(
      snapshot,
      position(1, 4),
      position(1, 4),
    );
    expect(range).toEqual({ start: 3, end: 4 });
    expect(offsetRangeToStoredRange(snapshot, range)).toEqual({
      start: position(1, 4),
      end: position(1, 4),
    });
  });

  it('round-trips a CRLF line-break range', () => {
    const snapshot = createTextSnapshot('abc\r\ndef');
    const range = storedRangeToOffsetRange(
      snapshot,
      position(1, 4),
      position(1, 4),
    );
    expect(range).toEqual({ start: 3, end: 5 });
    expect(offsetRangeToStoredRange(snapshot, range)).toEqual({
      start: position(1, 4),
      end: position(1, 4),
    });
  });

  it('round-trips surrogate-pair code units', () => {
    const snapshot = createTextSnapshot('a😀b');
    expect(
      storedRangeToOffsetRange(snapshot, position(1, 2), position(1, 2)),
    ).toEqual({ start: 1, end: 2 });
    expect(
      storedRangeToOffsetRange(snapshot, position(1, 2), position(1, 3)),
    ).toEqual({ start: 1, end: 3 });
    expect(
      offsetRangeToStoredRange(snapshot, { start: 0, end: 4 }),
    ).toEqual({ start: position(1, 1), end: position(1, 4) });
  });

  it('rejects empty and reversed stored ranges', () => {
    const snapshot = createTextSnapshot('abc');
    expect(() =>
      storedRangeToOffsetRange(snapshot, position(1, 3), position(1, 1)),
    ).toThrow(RangeError);
    expect(() => offsetRangeToStoredRange(snapshot, { start: 2, end: 2 })).toThrow(
      RangeError,
    );
  });
});

describe('run conversions', () => {
  it('converts stored runs to offset runs and back', () => {
    const snapshot = createTextSnapshot('abc\ndef');
    const stored = {
      tagId: 'tag',
      start: position(1, 1),
      end: position(1, 3),
    };
    const offset = storedRunToOffsetRun(snapshot, stored);
    expect(offset).toEqual({ tagId: 'tag', start: 0, end: 3 });
    expect(offsetRunToStoredRun(snapshot, offset)).toEqual(stored);
  });

  it('converts a run that covers a CRLF break', () => {
    const snapshot = createTextSnapshot('ab\r\ncd');
    const offset = storedRunToOffsetRun(snapshot, {
      tagId: 'tag',
      start: position(1, 3),
      end: position(1, 3),
    });
    expect(offset).toEqual({ tagId: 'tag', start: 2, end: 4 });
    expect(offsetRunToStoredRun(snapshot, offset)).toEqual({
      tagId: 'tag',
      start: position(1, 3),
      end: position(1, 3),
    });
  });
});
