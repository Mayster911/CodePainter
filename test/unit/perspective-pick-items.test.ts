import { describe, expect, it } from 'vitest';
import type { Perspective } from '../../src/core/types';
import { buildPerspectivePickItems } from '../../src/ui/perspective-pick-items';

function perspective(id: string, name: string): Perspective {
  return {
    id,
    name,
    tags: [],
    allowedTagOverlaps: [],
    files: new Map(),
  };
}

describe('buildPerspectivePickItems', () => {
  it('puts None first and preserves project order', () => {
    const items = buildPerspectivePickItems(
      [
        perspective('b0b0b0b0-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Notes'),
        perspective('a0a0a0a0-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Review'),
      ],
      'a0a0a0a0-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    );

    expect(items.map((item) => item.label)).toEqual([
      'None',
      'Notes',
      'Review',
    ]);
    expect(items[0]?.perspectiveId).toBeUndefined();
    expect(items[0]?.description).toBeUndefined();
    expect(items[1]?.description).toBeUndefined();
    expect(items[2]?.description).toBe('Active');
  });

  it('marks None active when no perspective is selected', () => {
    const items = buildPerspectivePickItems(
      [perspective('a0a0a0a0-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Review')],
      undefined,
    );

    expect(items[0]?.label).toBe('None');
    expect(items[0]?.description).toBe('Active');
    expect(items[1]?.description).toBeUndefined();
  });
});
