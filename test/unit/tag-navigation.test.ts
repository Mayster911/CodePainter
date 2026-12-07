import { describe, expect, it } from 'vitest';
import { cycleTag, tagByIndex } from '../../src/model/tag-navigation';
import { NONE_TAG, type Tag } from '../../src/core/types';

const TAG_A: Tag = {
  id: 'tag-a',
  meaning: 'A',
  color: '#11223344',
};
const TAG_B: Tag = {
  id: 'tag-b',
  meaning: 'B',
  color: '#55667788',
};

const TAGS: readonly Tag[] = [NONE_TAG, TAG_A, TAG_B];

describe('tagByIndex', () => {
  it('selects tags by zero-based palette position', () => {
    expect(tagByIndex(TAGS, 0)).toBe(NONE_TAG);
    expect(tagByIndex(TAGS, 1)).toBe(TAG_A);
    expect(tagByIndex(TAGS, 2)).toBe(TAG_B);
  });

  it('rejects out-of-range and non-integer indices', () => {
    expect(tagByIndex(TAGS, -1)).toBeUndefined();
    expect(tagByIndex(TAGS, 3)).toBeUndefined();
    expect(tagByIndex(TAGS, 1.5)).toBeUndefined();
  });
});

describe('cycleTag', () => {
  it('cycles forward and wraps', () => {
    expect(cycleTag(TAGS, NONE_TAG.id, 1)).toBe(TAG_A);
    expect(cycleTag(TAGS, TAG_A.id, 1)).toBe(TAG_B);
    expect(cycleTag(TAGS, TAG_B.id, 1)).toBe(NONE_TAG);
  });

  it('cycles backward and wraps', () => {
    expect(cycleTag(TAGS, NONE_TAG.id, -1)).toBe(TAG_B);
    expect(cycleTag(TAGS, TAG_A.id, -1)).toBe(NONE_TAG);
    expect(cycleTag(TAGS, TAG_B.id, -1)).toBe(TAG_A);
  });

  it('uses the first or last tag when none is active', () => {
    expect(cycleTag(TAGS, undefined, 1)).toBe(NONE_TAG);
    expect(cycleTag(TAGS, undefined, -1)).toBe(TAG_B);
  });

  it('returns nothing for an empty tag list', () => {
    expect(cycleTag([], undefined, 1)).toBeUndefined();
  });
});
