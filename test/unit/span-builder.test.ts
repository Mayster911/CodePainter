import { describe, expect, it } from 'vitest';
import { createTextSnapshot } from '../../src/core/positions';
import { buildSpans } from '../../src/core/span-builder';
import {
  NONE_TAG,
  type OffsetRun,
  type Tag,
} from '../../src/core/types';

const tags: Tag[] = [
  NONE_TAG,
  { id: 'tag-a', meaning: 'A', color: '#11223344' },
  { id: 'tag-b', meaning: 'B', color: '#55667788' },
];

function run(tagId: string, start: number, end: number): OffsetRun {
  return { tagId, start, end };
}

function snapshot(text: string) {
  return createTextSnapshot(text);
}

describe('buildSpans', () => {
  it('returns per-tag ranges in tag order', () => {
    const result = buildSpans(
      [run('tag-b', 4, 6), run('tag-a', 0, 2), run('tag-a', 2, 4)],
      tags,
      snapshot('abcdef'),
    );

    expect([...result.spans.keys()]).toEqual(['tag-a', 'tag-b']);
    expect(result.spans.get('tag-a')).toEqual([{ start: 0, end: 4 }]);
    expect(result.spans.get('tag-b')).toEqual([{ start: 4, end: 6 }]);
    expect(result.skipped).toEqual([]);
  });

  it('returns an empty map for no runs', () => {
    const result = buildSpans([], tags, snapshot('abcdef'));
    expect(result.spans.size).toBe(0);
    expect(result.skipped).toEqual([]);
  });

  it('omits tags without ranges', () => {
    const result = buildSpans(
      [run('tag-a', 0, 2)],
      tags,
      snapshot('abcdef'),
    );
    expect(result.spans.has('tag-b')).toBe(false);
  });

  it('merges same-tag runs including line-end adjacency', () => {
    const result = buildSpans(
      [run('tag-a', 0, 2), run('tag-a', 3, 5)],
      tags,
      snapshot('ab\ncd'),
    );
    expect(result.spans.get('tag-a')).toEqual([{ start: 0, end: 5 }]);
  });

  it('skips invalid, none, and unknown-tag runs', () => {
    const result = buildSpans(
      [
        run('tag-a', -1, 2),
        run('tag-a', 2, 2),
        run('tag-a', 5, 99),
        run(NONE_TAG.id, 0, 2),
        run('unknown', 1, 2),
      ],
      tags,
      snapshot('abcdef'),
    );

    expect(result.spans.size).toBe(0);
    expect(result.skipped).toEqual([
      { run: run('tag-a', -1, 2), reason: 'invalid-bounds' },
      { run: run('tag-a', 2, 2), reason: 'invalid-bounds' },
      { run: run('tag-a', 5, 99), reason: 'invalid-bounds' },
      { run: run(NONE_TAG.id, 0, 2), reason: 'none-tag' },
      { run: run('unknown', 1, 2), reason: 'unknown-tag' },
    ]);
  });

  it('keeps valid runs when mixed with skipped runs', () => {
    const result = buildSpans(
      [run('tag-a', 0, 2), run('unknown', 2, 3), run('tag-b', 3, 4)],
      tags,
      snapshot('abcdef'),
    );

    expect(result.spans.get('tag-a')).toEqual([{ start: 0, end: 2 }]);
    expect(result.spans.get('tag-b')).toEqual([{ start: 3, end: 4 }]);
    expect(result.skipped).toHaveLength(1);
  });

  it('does not mutate the input runs or tags', () => {
    const runs = [run('tag-a', 0, 2)];
    const runCopy = runs.map((item) => ({ ...item }));
    const tagCopy = tags.map((item) => ({ ...item }));

    buildSpans(runs, tags, snapshot('abcdef'));

    expect(runs).toEqual(runCopy);
    expect(tags).toEqual(tagCopy);
  });
});
