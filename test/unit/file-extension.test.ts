import { describe, expect, it } from 'vitest';
import { normalizeFileExtension } from '../../src/model/file-extension';

describe('normalizeFileExtension', () => {
  it('accepts lowercase extensions', () => {
    expect(normalizeFileExtension('ts')).toBe('ts');
    expect(normalizeFileExtension('cpp')).toBe('cpp');
    expect(normalizeFileExtension('c++')).toBe('c++');
  });

  it('trims whitespace, lowercases, and strips one leading dot', () => {
    expect(normalizeFileExtension('  .PY  ')).toBe('py');
    expect(normalizeFileExtension('.tsx')).toBe('tsx');
  });

  it('accepts digits and separators after the first character', () => {
    expect(normalizeFileExtension('mp4')).toBe('mp4');
    expect(normalizeFileExtension('my-ext')).toBe('my-ext');
    expect(normalizeFileExtension('my_ext')).toBe('my_ext');
  });

  it('rejects empty, dotted, spaced, or path-like values', () => {
    for (const value of ['', '   ', '.', '..ts', 'a.b', 'a b', 'a/b', 'a\\b']) {
      expect(() => normalizeFileExtension(value)).toThrow(/file extensions/);
    }
  });

  it('rejects values that start with a separator', () => {
    for (const value of ['-ts', '_ts', '+ts']) {
      expect(() => normalizeFileExtension(value)).toThrow(/file extensions/);
    }
  });

  it('rejects overly long values', () => {
    expect(() => normalizeFileExtension('a'.repeat(65))).toThrow(
      /file extensions/,
    );
  });
});
