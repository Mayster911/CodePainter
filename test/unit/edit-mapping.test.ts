import { describe, expect, it } from 'vitest';
import {
  isWholeDocumentReplacement,
  mapRunThroughChange,
  mapRunsThroughChanges,
  type OffsetContentChange,
} from '../../src/core/edit-mapping';
import type { OffsetRun } from '../../src/core/types';

const TAG = 'tag-a';

function run(start: number, end: number, tagId = TAG): OffsetRun {
  return { tagId, start, end };
}

function change(start: number, end: number, newLength: number): OffsetContentChange {
  return { start, end, newLength };
}

describe('mapRunThroughChange', () => {
  it('shifts a run when text is inserted before it', () => {
    expect(mapRunThroughChange(run(5, 10), change(2, 2, 3))).toEqual(run(8, 13));
  });

  it('shifts a run when text is inserted at its start without extending it', () => {
    expect(mapRunThroughChange(run(5, 10), change(5, 5, 2))).toEqual(run(7, 12));
  });

  it('extends a run when text is inserted inside it', () => {
    expect(mapRunThroughChange(run(5, 10), change(7, 7, 3))).toEqual(run(5, 13));
  });

  it('leaves a run unchanged when text is inserted at or after its end', () => {
    expect(mapRunThroughChange(run(5, 10), change(10, 10, 4))).toEqual(run(5, 10));
    expect(mapRunThroughChange(run(5, 10), change(12, 12, 4))).toEqual(run(5, 10));
  });

  it('shifts a run when a deletion ends at its start', () => {
    expect(mapRunThroughChange(run(5, 10), change(3, 5, 0))).toEqual(run(3, 8));
  });

  it('leaves a run unchanged when a deletion starts at its end', () => {
    expect(mapRunThroughChange(run(5, 10), change(10, 12, 0))).toEqual(run(5, 10));
  });

  it('keeps the surviving right piece when a deletion overlaps the left', () => {
    expect(mapRunThroughChange(run(5, 10), change(3, 7, 0))).toEqual(run(3, 6));
  });

  it('shrinks a run when a deletion is inside it', () => {
    expect(mapRunThroughChange(run(5, 10), change(7, 8, 0))).toEqual(run(5, 9));
  });

  it('keeps the surviving left piece when a deletion overlaps the right', () => {
    expect(mapRunThroughChange(run(5, 10), change(8, 12, 0))).toEqual(run(5, 8));
  });

  it('drops a run fully covered by a deletion', () => {
    expect(mapRunThroughChange(run(5, 10), change(3, 12, 0))).toBeNull();
    expect(mapRunThroughChange(run(5, 10), change(5, 10, 0))).toBeNull();
  });

  it('paints replacement text that overlaps the run', () => {
    expect(mapRunThroughChange(run(5, 10), change(7, 9, 3))).toEqual(run(5, 11));
  });

  it('paints replacement text when the replacement covers the run', () => {
    expect(mapRunThroughChange(run(5, 10), change(3, 12, 4))).toEqual(run(3, 7));
  });
});

describe('mapRunsThroughChanges', () => {
  it('applies multiple changes last to first', () => {
    // Text "abcdef": delete "c" at [2,3) and insert "ZZ" at [4,4). The run
    // covers "bcde" and ends up covering "bdZZe".
    const mapped = mapRunsThroughChanges(
      [run(1, 5)],
      [change(2, 3, 0), change(4, 4, 2)],
    );
    expect(mapped).toEqual([run(1, 6)]);
  });

  it('leaves unaffected runs untouched and copies them', () => {
    const original = run(20, 25);
    const mapped = mapRunsThroughChanges([original], [change(0, 2, 0)]);
    expect(mapped).toEqual([run(18, 23)]);
    expect(mapped[0]).not.toBe(original);
  });

  it('drops runs removed by a change and keeps the rest', () => {
    const mapped = mapRunsThroughChanges(
      [run(0, 2), run(4, 6)],
      [change(0, 4, 0)],
    );
    expect(mapped).toEqual([run(0, 2)]);
  });
});

describe('isWholeDocumentReplacement', () => {
  it('detects a single change spanning the whole document', () => {
    expect(isWholeDocumentReplacement([change(0, 10, 20)], 10)).toBe(true);
  });

  it('rejects partial changes, multiple changes, and empty documents', () => {
    expect(isWholeDocumentReplacement([change(0, 9, 20)], 10)).toBe(false);
    expect(isWholeDocumentReplacement([change(1, 10, 20)], 10)).toBe(false);
    expect(
      isWholeDocumentReplacement([change(0, 5, 0), change(5, 10, 0)], 10),
    ).toBe(false);
    expect(isWholeDocumentReplacement([change(0, 0, 5)], 0)).toBe(false);
  });
});
