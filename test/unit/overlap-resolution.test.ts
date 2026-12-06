import { describe, expect, it } from 'vitest';
import type { StoredRun } from '../../src/core/types';
import {
  findOverlapFiles,
  keepOnlyTagInOverlaps,
  runsOverlap,
} from '../../src/model/overlap-resolution';

const A = 'tag-a';
const B = 'tag-b';
const C = 'tag-c';

function run(
  tagId: string,
  startLine: number,
  startColumn: number,
  endLine: number,
  endColumn: number,
): StoredRun {
  return {
    tagId,
    start: { line: startLine, column: startColumn },
    end: { line: endLine, column: endColumn },
  };
}

describe('overlap-resolution', () => {
  it('treats touching inclusive ranges as overlapping', () => {
    const first = run(A, 1, 1, 1, 5);
    expect(runsOverlap(first, run(B, 1, 5, 1, 8))).toBe(true);
    expect(runsOverlap(first, run(B, 1, 6, 1, 8))).toBe(false);
  });

  it('finds only files with actual tag overlaps', () => {
    const files = new Map<string, StoredRun[]>([
      ['a.ts', [run(A, 1, 1, 1, 5), run(B, 1, 3, 1, 7)]],
      ['b.ts', [run(A, 1, 1, 1, 2), run(B, 2, 1, 2, 2)]],
      ['c.ts', [run(A, 1, 1, 1, 2), run(C, 1, 1, 1, 2)]],
    ]);

    expect(findOverlapFiles(files, A, B)).toEqual(['a.ts']);
  });

  it('keeps the chosen tag and deletes only overlapping runs of the other', () => {
    const files = new Map<string, StoredRun[]>([
      [
        'a.ts',
        [
          run(A, 1, 1, 1, 5),
          run(B, 1, 3, 1, 7),
          run(B, 2, 1, 2, 3),
          run(C, 3, 1, 3, 2),
        ],
      ],
      ['b.ts', [run(B, 1, 1, 1, 2)]],
    ]);

    const result = keepOnlyTagInOverlaps(files, A, B);
    expect(result.get('b.ts')).toEqual([run(B, 1, 1, 1, 2)]);
    expect(result.get('a.ts')).toEqual([
      run(A, 1, 1, 1, 5),
      run(B, 2, 1, 2, 3),
      run(C, 3, 1, 3, 2),
    ]);
  });

  it('can keep the other tag instead', () => {
    const files = new Map<string, StoredRun[]>([
      ['a.ts', [run(A, 1, 1, 1, 5), run(B, 1, 3, 1, 7)]],
    ]);

    const result = keepOnlyTagInOverlaps(files, B, A);
    expect(result.get('a.ts')).toEqual([run(B, 1, 3, 1, 7)]);
  });
});
