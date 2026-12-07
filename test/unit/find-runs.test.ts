import { describe, expect, it } from 'vitest';
import { buildNoTagResults } from '../../src/model/find-runs';
import type { StoredRun } from '../../src/core/types';

function run(tagId: string, line: number, column: number, endColumn: number): StoredRun {
  return {
    tagId,
    start: { line, column },
    end: { line, column: endColumn },
  };
}

describe('buildNoTagResults', () => {
  it('reports trimmed untagged spans around existing runs', () => {
    const built = buildNoTagResults(
      [
        {
          path: 'a.ts',
          text: 'alpha beta\n',
          runs: [run('tag-a', 1, 1, 5)],
        },
      ],
      100,
    );

    expect(built.truncated).toBe(false);
    expect(built.results).toHaveLength(1);
    expect(built.results[0]).toMatchObject({
      path: 'a.ts',
      tagId: null,
      tagMeaning: 'No Tag',
      label: '1:7–1:10',
      preview: 'beta',
    });
  });

  it('skips whitespace-only gaps and trims span edges', () => {
    const built = buildNoTagResults(
      [
        {
          path: 'a.ts',
          text: ' a b c ',
          runs: [],
        },
        {
          path: 'b.ts',
          text: '   \n',
          runs: [],
        },
      ],
      100,
    );

    expect(built.results).toHaveLength(1);
    expect(built.results[0]).toMatchObject({
      path: 'a.ts',
      label: '1:2–1:6',
      preview: 'a b c',
    });
  });

  it('merges same-tag runs across whitespace before computing gaps', () => {
    const built = buildNoTagResults(
      [
        {
          path: 'a.ts',
          text: '111\n\n222',
          runs: [run('tag-a', 1, 1, 3), run('tag-a', 3, 1, 3)],
        },
      ],
      100,
    );

    expect(built.results).toEqual([]);
  });

  it('truncates at the requested limit', () => {
    const built = buildNoTagResults(
      [
        { path: 'a.ts', text: 'a', runs: [] },
        { path: 'b.ts', text: 'b', runs: [] },
      ],
      1,
    );

    expect(built.truncated).toBe(true);
    expect(built.results).toHaveLength(1);
  });
});
