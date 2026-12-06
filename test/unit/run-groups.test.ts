import { describe, expect, it } from 'vitest';
import { buildRunGroups } from '../../src/model/run-groups';
import { NONE_TAG, type StoredRun, type Tag } from '../../src/core/types';

const TAG_A: Tag = {
  id: '1a1a1a1a-1111-4111-8111-111111111111',
  meaning: 'Reviewed',
  color: '#5CB85C80',
};
const TAG_B: Tag = {
  id: '2b2b2b2b-2222-4222-8222-222222222222',
  meaning: 'Question',
  color: '#D9534F80',
};

const TEXT = 'const alpha = 1;\nconst beta = 2;\n';

function run(tagId: string, line: number, column: number, endColumn: number): StoredRun {
  return {
    tagId,
    start: { line, column },
    end: { line, column: endColumn },
  };
}

describe('buildRunGroups', () => {
  it('keeps perspective tag order and skips No Tag', () => {
    const groups = buildRunGroups(
      [run(TAG_B.id, 2, 1, 5), run(TAG_A.id, 1, 1, 6), run(NONE_TAG.id, 1, 1, 2)],
      [NONE_TAG, TAG_A, TAG_B],
      TEXT,
    );

    expect(groups.map((group) => group.tag.id)).toEqual([TAG_A.id, TAG_B.id]);
    expect(groups[0]?.runs).toHaveLength(1);
    expect(groups[1]?.runs).toHaveLength(1);
  });

  it('labels inclusive positions and collapses whitespace previews', () => {
    const groups = buildRunGroups(
      [run(TAG_A.id, 1, 1, 11)],
      [NONE_TAG, TAG_A],
      TEXT,
    );

    expect(groups[0]?.runs[0]?.label).toBe('1:1–1:11');
    expect(groups[0]?.runs[0]?.preview).toBe('const alpha');
  });

  it('drops out-of-bounds runs', () => {
    const groups = buildRunGroups(
      [
        run(TAG_A.id, 1, 1, 6),
        run(TAG_B.id, 9, 1, 2),
      ],
      [NONE_TAG, TAG_A, TAG_B],
      TEXT,
    );

    expect(groups).toHaveLength(1);
    expect(groups[0]?.tag.id).toBe(TAG_A.id);
  });

  it('truncates long previews', () => {
    const longText = 'x'.repeat(200);
    const groups = buildRunGroups(
      [{ tagId: TAG_A.id, start: { line: 1, column: 1 }, end: { line: 1, column: 200 } }],
      [NONE_TAG, TAG_A],
      longText,
    );

    expect(groups[0]?.runs[0]?.preview.endsWith('…')).toBe(true);
    expect(groups[0]?.runs[0]?.preview.length).toBeLessThanOrEqual(80);
  });
});
