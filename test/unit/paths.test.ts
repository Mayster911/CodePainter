import { describe, expect, it } from 'vitest';
import { findPathKey } from '../../src/core/paths';

describe('findPathKey', () => {
  const files = new Map<string, number>([
    ['src/a.ts', 1],
    ['SRC/B.ts', 2],
  ]);

  it('prefers an exact key', () => {
    expect(findPathKey(files, 'src/a.ts', false)).toBe('src/a.ts');
    expect(findPathKey(files, 'src/a.ts', true)).toBe('src/a.ts');
  });

  it('ignores case only when requested', () => {
    expect(findPathKey(files, 'src/A.TS', false)).toBeUndefined();
    expect(findPathKey(files, 'src/A.TS', true)).toBe('src/a.ts');
    expect(findPathKey(files, 'src/b.TS', true)).toBe('SRC/B.ts');
  });

  it('returns undefined for an unknown path', () => {
    expect(findPathKey(files, 'src/missing.ts', true)).toBeUndefined();
  });
});
