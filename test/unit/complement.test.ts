import { describe, expect, it } from 'vitest';
import { computeUntaggedSpans } from '../../src/core/complement';
import { createTextSnapshot } from '../../src/core/positions';
import type { OffsetRun } from '../../src/core/types';

function run(tagId: string, start: number, end: number): OffsetRun {
  return { tagId, start, end };
}

function spans(text: string, runs: readonly OffsetRun[]) {
  return computeUntaggedSpans(runs, createTextSnapshot(text));
}

describe('computeUntaggedSpans', () => {
  it('returns the whole document when there are no runs', () => {
    expect(spans('abcdef', [])).toEqual({
      spans: [{ start: 0, end: 6 }],
      invalidRuns: [],
    });
  });

  it('returns nothing when the whole document is covered', () => {
    expect(spans('abcdef', [run('t', 0, 6)])).toEqual({
      spans: [],
      invalidRuns: [],
    });
  });

  it('returns interior gaps', () => {
    expect(spans('abcdef', [run('t', 0, 2), run('u', 4, 6)])).toEqual({
      spans: [{ start: 2, end: 4 }],
      invalidRuns: [],
    });
  });

  it('returns leading and trailing gaps', () => {
    expect(spans('abcdef', [run('t', 3, 5)])).toEqual({
      spans: [
        { start: 0, end: 3 },
        { start: 5, end: 6 },
      ],
      invalidRuns: [],
    });
  });

  it('returns a line-break-only gap', () => {
    expect(spans('a\nb', [run('t', 0, 1), run('t', 2, 3)])).toEqual({
      spans: [{ start: 1, end: 2 }],
      invalidRuns: [],
    });
  });

  it('unions runs of every tag and merges adjacent coverage', () => {
    expect(
      spans('abcdef', [
        run('t', 0, 2),
        run('u', 1, 4),
        run('v', 4, 6),
      ]),
    ).toEqual({
      spans: [],
      invalidRuns: [],
    });
  });

  it('returns an empty result for empty text', () => {
    expect(spans('', [])).toEqual({ spans: [], invalidRuns: [] });
  });

  it('ignores invalid runs and reports them', () => {
    const invalid = [
      run('t', -1, 2),
      run('t', 0, 0),
      run('t', 3, 2),
      run('t', 5, 99),
    ];
    expect(spans('abcdef', [...invalid, run('t', 2, 3)])).toEqual({
      spans: [
        { start: 0, end: 2 },
        { start: 3, end: 6 },
      ],
      invalidRuns: invalid,
    });
  });

  it('does not mutate its inputs', () => {
    const runs = [run('t', 1, 3)];
    const copy = runs.map((item) => ({ ...item }));
    computeUntaggedSpans(runs, createTextSnapshot('abcdef'));
    expect(runs).toEqual(copy);
  });
});
