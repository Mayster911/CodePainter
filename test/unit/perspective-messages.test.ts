import { describe, expect, it } from 'vitest';
import { parsePerspectiveMessage } from '../../src/shared/messages';

describe('parsePerspectiveMessage file extensions', () => {
  it('accepts addFileExtension messages', () => {
    const parsed = parsePerspectiveMessage({
      type: 'addFileExtension',
      extension: 'py',
    });
    expect(parsed).toEqual({
      ok: true,
      message: { type: 'addFileExtension', extension: 'py' },
    });
  });

  it('accepts removeFileExtension messages', () => {
    const parsed = parsePerspectiveMessage({
      type: 'removeFileExtension',
      extension: 'ts',
    });
    expect(parsed).toEqual({
      ok: true,
      message: { type: 'removeFileExtension', extension: 'ts' },
    });
  });

  it('rejects extension messages without a string extension', () => {
    expect(
      parsePerspectiveMessage({ type: 'addFileExtension' }).ok,
    ).toBe(false);
    expect(
      parsePerspectiveMessage({
        type: 'removeFileExtension',
        extension: 42,
      }).ok,
    ).toBe(false);
  });

  it('rejects overly long extension input', () => {
    const parsed = parsePerspectiveMessage({
      type: 'addFileExtension',
      extension: 'a'.repeat(201),
    });
    expect(parsed.ok).toBe(false);
  });
});
