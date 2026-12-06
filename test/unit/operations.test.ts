import { describe, expect, it } from 'vitest';
import { createTextSnapshot } from '../../src/core/positions';
import {
  applyToSelections,
  eraseSelections,
  mergeSameTagRuns,
  normalizeOffsetRuns,
  normalizeOffsetRunsLenient,
  offsetRunsEqual,
  tagsAtOffset,
} from '../../src/core/operations';
import {
  NONE_TAG,
  pairKey,
  type OffsetRun,
  type PairKey,
} from '../../src/core/types';

function run(tagId: string, start: number, end: number): OffsetRun {
  return { tagId, start, end };
}

function allowed(
  ...pairs: ReadonlyArray<readonly [string, string]>
): ReadonlySet<PairKey> {
  return new Set(pairs.map(([a, b]) => pairKey(a, b)));
}

function snapshot(text: string) {
  return createTextSnapshot(text);
}

describe('mergeSameTagRuns', () => {
  it('merges overlapping and strictly adjacent runs', () => {
    const text = snapshot('abcdef');
    expect(
      mergeSameTagRuns([run('t', 4, 6), run('t', 0, 3), run('t', 2, 5)], text),
    ).toEqual([run('t', 0, 6)]);

    expect(
      mergeSameTagRuns([run('t', 0, 2), run('t', 2, 4)], text),
    ).toEqual([run('t', 0, 4)]);
  });

  it('merges a line-end run with the next line-start run (LF)', () => {
    const text = snapshot('ab\ncd');
    expect(
      mergeSameTagRuns([run('t', 0, 2), run('t', 3, 5)], text),
    ).toEqual([run('t', 0, 5)]);
  });

  it('merges a line-end run with the next line-start run (CRLF)', () => {
    const text = snapshot('ab\r\ncd');
    expect(
      mergeSameTagRuns([run('t', 0, 2), run('t', 4, 6)], text),
    ).toEqual([run('t', 0, 6)]);
  });

  it('merges a line-end run with the next line-start run (CR)', () => {
    const text = snapshot('ab\rcd');
    expect(
      mergeSameTagRuns([run('t', 0, 2), run('t', 3, 5)], text),
    ).toEqual([run('t', 0, 5)]);
  });

  it('does not merge across a blank line followed by content', () => {
    const text = snapshot('a\n\nb');
    expect(
      mergeSameTagRuns([run('t', 0, 1), run('t', 3, 4)], text),
    ).toEqual([run('t', 0, 1), run('t', 3, 4)]);
  });

  it('merges across a blank line when the next run starts at its break', () => {
    const text = snapshot('a\n\nb');
    expect(
      mergeSameTagRuns([run('t', 0, 1), run('t', 2, 4)], text),
    ).toEqual([run('t', 0, 4)]);
  });

  it('does not merge runs separated by content on the same line', () => {
    const text = snapshot('abcd');
    expect(
      mergeSameTagRuns([run('t', 0, 1), run('t', 2, 3)], text),
    ).toEqual([run('t', 0, 1), run('t', 2, 3)]);
  });

  it('does not merge different tags', () => {
    const text = snapshot('abcd');
    expect(
      mergeSameTagRuns([run('t', 0, 2), run('u', 1, 3)], text),
    ).toEqual([run('t', 0, 2), run('u', 1, 3)]);
  });
});

describe('normalizeOffsetRuns', () => {
  it('drops invalid and out-of-bounds runs', () => {
    const text = snapshot('abcde');
    expect(
      normalizeOffsetRuns(
        [
          run('t', -1, 2),
          run('t', 0, 0),
          run('t', 3, 2),
          run('t', 1, 99),
          run('t', 1, 3),
        ],
        text,
        allowed(),
      ),
    ).toEqual([run('t', 1, 3)]);
  });

  it('sorts deterministically', () => {
    const text = snapshot('abcdef');
    expect(
      normalizeOffsetRuns(
        [run('z', 2, 4), run('a', 0, 2), run('m', 0, 2)],
        text,
        allowed(['a', 'm'], ['a', 'z'], ['m', 'z']),
      ),
    ).toEqual([run('a', 0, 2), run('m', 0, 2), run('z', 2, 4)]);
  });

  it('rejects disallowed cross-tag overlaps', () => {
    const text = snapshot('abcd');
    expect(() =>
      normalizeOffsetRuns([run('a', 0, 3), run('b', 2, 4)], text, allowed()),
    ).toThrow(/Disallowed overlap/);
  });

  it('accepts allowed cross-tag overlaps', () => {
    const text = snapshot('abcd');
    expect(
      normalizeOffsetRuns(
        [run('a', 0, 3), run('b', 2, 4)],
        text,
        allowed(['a', 'b']),
      ),
    ).toEqual([run('a', 0, 3), run('b', 2, 4)]);
  });
});

describe('applyToSelections with a normal tag', () => {
  it('adds the active tag to an empty run list', () => {
    const text = snapshot('abcdef');
    expect(
      applyToSelections([], [{ start: 1, end: 3 }], 't', allowed(), text),
    ).toEqual([run('t', 1, 3)]);
  });

  it('merges with existing runs of the active tag', () => {
    const text = snapshot('abcdef');
    expect(
      applyToSelections(
        [run('t', 0, 2)],
        [{ start: 2, end: 4 }],
        't',
        allowed(),
        text,
      ),
    ).toEqual([run('t', 0, 4)]);
  });

  it('removes and splits disallowed overlapping tags', () => {
    const text = snapshot('abcdef');
    expect(
      applyToSelections(
        [run('u', 0, 6)],
        [{ start: 2, end: 4 }],
        't',
        allowed(),
        text,
      ),
    ).toEqual([run('u', 0, 2), run('t', 2, 4), run('u', 4, 6)]);
  });

  it('preserves allowed overlapping tags', () => {
    const text = snapshot('abcdef');
    expect(
      applyToSelections(
        [run('u', 0, 6)],
        [{ start: 2, end: 4 }],
        't',
        allowed(['t', 'u']),
        text,
      ),
    ).toEqual([run('u', 0, 6), run('t', 2, 4)]);
  });

  it('leaves runs outside the selection unchanged', () => {
    const text = snapshot('abcdef');
    expect(
      applyToSelections(
        [run('u', 0, 1), run('v', 5, 6)],
        [{ start: 2, end: 4 }],
        't',
        allowed(),
        text,
      ),
    ).toEqual([run('u', 0, 1), run('t', 2, 4), run('v', 5, 6)]);
  });
});

describe('applyToSelections with No Tag', () => {
  it('erases a fully covered run', () => {
    const text = snapshot('abcdef');
    expect(
      applyToSelections(
        [run('t', 2, 4)],
        [{ start: 0, end: 6 }],
        NONE_TAG.id,
        allowed(),
        text,
      ),
    ).toEqual([]);
  });

  it('splits covered runs into surviving pieces', () => {
    const text = snapshot('abcdef');
    expect(
      applyToSelections(
        [run('t', 0, 6)],
        [{ start: 2, end: 4 }],
        NONE_TAG.id,
        allowed(),
        text,
      ),
    ).toEqual([run('t', 0, 2), run('t', 4, 6)]);
  });

  it('erases every tag in the selection', () => {
    const text = snapshot('abcdef');
    expect(
      applyToSelections(
        [run('t', 0, 3), run('u', 2, 5)],
        [{ start: 1, end: 4 }],
        NONE_TAG.id,
        allowed(['t', 'u']),
        text,
      ),
    ).toEqual([run('t', 0, 1), run('u', 4, 5)]);
  });
});

describe('applyToSelections with multiple selections', () => {
  it('processes all non-empty selections in one operation', () => {
    const text = snapshot('abcdef');
    expect(
      applyToSelections(
        [run('u', 1, 5)],
        [
          { start: 0, end: 2 },
          { start: 4, end: 6 },
        ],
        't',
        allowed(),
        text,
      ),
    ).toEqual([run('t', 0, 2), run('u', 2, 4), run('t', 4, 6)]);
  });

  it('merges overlapping and adjacent selections', () => {
    const text = snapshot('abcdef');
    expect(
      applyToSelections(
        [],
        [
          { start: 0, end: 3 },
          { start: 2, end: 5 },
          { start: 5, end: 6 },
        ],
        't',
        allowed(),
        text,
      ),
    ).toEqual([run('t', 0, 6)]);
  });

  it('drops empty selections', () => {
    const text = snapshot('abcdef');
    expect(
      applyToSelections(
        [run('t', 0, 2)],
        [{ start: 3, end: 3 }],
        't',
        allowed(),
        text,
      ),
    ).toEqual([run('t', 0, 2)]);
  });

  it('keeps adjacent whitespace and non-whitespace selections separate', () => {
    const text = snapshot('ab  cd');
    expect(
      applyToSelections(
        [run('u', 0, 2)],
        [
          { start: 2, end: 4 },
          { start: 4, end: 6 },
        ],
        't',
        allowed(),
        text,
      ),
    ).toEqual([run('u', 0, 4), run('t', 4, 6)]);
  });

  it('clamps selections to the document', () => {
    const text = snapshot('abc');
    expect(
      applyToSelections(
        [],
        [
          { start: -5, end: 2 },
          { start: 2, end: 10 },
        ],
        't',
        allowed(),
        text,
      ),
    ).toEqual([run('t', 0, 3)]);
  });
});

describe('applyToSelections no-op', () => {
  it('returns a result equal to the input for an identical paint', () => {
    const text = snapshot('abcd');
    const before = [run('t', 0, 4)];
    const after = applyToSelections(
      before,
      [{ start: 0, end: 4 }],
      't',
      allowed(),
      text,
    );
    expect(offsetRunsEqual(before, after)).toBe(true);
  });

  it('reports different run lists as unequal', () => {
    expect(
      offsetRunsEqual([run('t', 0, 2)], [run('t', 0, 3)]),
    ).toBe(false);
    expect(offsetRunsEqual([run('t', 0, 2)], [run('u', 0, 2)])).toBe(false);
    expect(offsetRunsEqual([run('t', 0, 2)], [])).toBe(false);
  });
});

describe('whitespace inheritance', () => {
  it('inherits the tag before the selection', () => {
    const text = snapshot('ab   cd');
    expect(
      applyToSelections(
        [run('u', 0, 2)],
        [{ start: 2, end: 5 }],
        't',
        allowed(),
        text,
      ),
    ).toEqual([run('u', 0, 5)]);
  });

  it('inherits the tag after a selection at the start of the file', () => {
    const text = snapshot('   abc');
    expect(
      applyToSelections(
        [run('u', 3, 4)],
        [{ start: 0, end: 3 }],
        't',
        allowed(),
        text,
      ),
    ).toEqual([run('u', 0, 4)]);
  });

  it('erases whitespace when the adjacent character is untagged', () => {
    const text = snapshot('ab   ');
    expect(
      applyToSelections(
        [],
        [{ start: 2, end: 5 }],
        't',
        allowed(),
        text,
      ),
    ).toEqual([]);
  });

  it('falls back to the active tag when there is no adjacent character', () => {
    const text = snapshot('   ');
    expect(
      applyToSelections(
        [],
        [{ start: 0, end: 3 }],
        't',
        allowed(),
        text,
      ),
    ).toEqual([run('t', 0, 3)]);
  });

  it('inherits a tag covering a line break adjacent to the selection', () => {
    const text = snapshot('ab\n   ');
    expect(
      applyToSelections(
        [run('u', 2, 3)],
        [{ start: 3, end: 6 }],
        't',
        allowed(),
        text,
      ),
    ).toEqual([run('u', 2, 6)]);
  });

  it('inherits every overlapping tag from the adjacent character', () => {
    const text = snapshot('ab  ');
    const result = applyToSelections(
      [run('u', 0, 2), run('v', 0, 2)],
      [{ start: 2, end: 4 }],
      't',
      allowed(['u', 'v']),
      text,
    );
    expect(result).toEqual([run('u', 0, 4), run('v', 0, 4)]);
  });

  it('does not look past an untagged previous character', () => {
    const text = snapshot('ab  cd');
    expect(
      applyToSelections(
        [run('u', 4, 6)],
        [{ start: 2, end: 4 }],
        't',
        allowed(),
        text,
      ),
    ).toEqual([run('u', 4, 6)]);
  });

  it('treats tabs and newlines as whitespace', () => {
    const text = snapshot('a\t\n  b');
    expect(
      applyToSelections(
        [run('u', 0, 2)],
        [{ start: 2, end: 5 }],
        't',
        allowed(),
        text,
      ),
    ).toEqual([run('u', 0, 5)]);
  });

  it('always erases with No Tag, even for whitespace', () => {
    const text = snapshot('ab  cd');
    expect(
      applyToSelections(
        [run('u', 0, 6)],
        [{ start: 2, end: 4 }],
        NONE_TAG.id,
        allowed(),
        text,
      ),
    ).toEqual([run('u', 0, 2), run('u', 4, 6)]);
  });
});

describe('input immutability', () => {
  it('does not mutate the runs or selections', () => {
    const text = snapshot('abcdef');
    const runs: readonly OffsetRun[] = Object.freeze([
      Object.freeze(run('t', 0, 2)),
      Object.freeze(run('u', 3, 5)),
    ]);
    const selections = Object.freeze([
      Object.freeze({ start: 1, end: 4 }),
    ]);

    expect(() =>
      applyToSelections(runs, selections, 't', allowed(['t', 'u']), text),
    ).not.toThrow();
    expect(runs).toEqual([run('t', 0, 2), run('u', 3, 5)]);
    expect(selections).toEqual([{ start: 1, end: 4 }]);
  });
});

describe('eraseSelections', () => {
  it('is applyToSelections with the reserved none tag', () => {
    const text = snapshot('abcdef');
    expect(
      eraseSelections(
        [run('t', 0, 6)],
        [{ start: 1, end: 5 }],
        allowed(),
        text,
      ),
    ).toEqual([run('t', 0, 1), run('t', 5, 6)]);
  });

  it('keeps pre-existing allowed overlaps outside the erased range', () => {
    const text = snapshot('abcdef');
    expect(
      eraseSelections(
        [run('u', 0, 6), run('v', 0, 6)],
        [{ start: 2, end: 4 }],
        allowed(['u', 'v']),
        text,
      ),
    ).toEqual([
      run('u', 0, 2),
      run('v', 0, 2),
      run('u', 4, 6),
      run('v', 4, 6),
    ]);
  });
});

describe('normalizeOffsetRunsLenient', () => {
  it('keeps allowed overlaps and drops disallowed conflicts', () => {
    const text = snapshot('abcdef');
    expect(
      normalizeOffsetRunsLenient(
        [run('u', 0, 4), run('v', 2, 6), run('w', 1, 3)],
        text,
        allowed(['u', 'v']),
      ),
    ).toEqual([run('u', 0, 4), run('v', 2, 6)]);
  });

  it('keeps the earlier run when two disallowed runs overlap', () => {
    const text = snapshot('abcdef');
    expect(
      normalizeOffsetRunsLenient(
        [run('u', 0, 4), run('v', 2, 6)],
        text,
        allowed(),
      ),
    ).toEqual([run('u', 0, 4)]);
  });

  it('drops invalid ranges and merges same-tag runs', () => {
    const text = snapshot('abcdef');
    expect(
      normalizeOffsetRunsLenient(
        [run('u', 0, 2), run('u', 2, 4), run('u', 5, 20)],
        text,
        allowed(),
      ),
    ).toEqual([run('u', 0, 4)]);
  });
});

describe('tagsAtOffset', () => {
  it('reports every tag covering a code unit', () => {
    const runs = [run('t', 0, 2), run('u', 1, 3)];
    expect([...tagsAtOffset(runs, 0)]).toEqual(['t']);
    expect([...tagsAtOffset(runs, 1)].sort()).toEqual(['t', 'u']);
    expect([...tagsAtOffset(runs, 2)]).toEqual(['u']);
    expect([...tagsAtOffset(runs, 3)]).toEqual([]);
  });

  it('includes a run covering a line break', () => {
    const text = snapshot('ab\nc');
    expect([...tagsAtOffset([run('t', 2, 3)], 2)]).toEqual(['t']);
    expect([...tagsAtOffset([run('t', 2, 3)], 3)]).toEqual([]);
  });
});
