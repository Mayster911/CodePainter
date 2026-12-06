import { describe, expect, it } from 'vitest';
import { ConfigParseError } from '../../src/model/errors';
import { migrate } from '../../src/model/migrate';
import {
  formatSchemaError,
  RawProjectSchema,
  type RawProject,
} from '../../src/model/schema';

const PERSPECTIVE_ID = '0f0a6f0e-6a2b-4c4e-9a2e-6a2b4c4e9a2e';
const TAG_ID = '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b';

function validRaw(): RawProject {
  return {
    version: 1,
    'file-extensions': ['ts'],
    perspectives: [
      {
        id: PERSPECTIVE_ID,
        name: 'Review',
        tags: [
          { id: TAG_ID, meaning: 'Reviewed', color: '#5CB85C80' },
        ],
        'allowed-tag-overlaps': [],
        files: {},
      },
    ],
  };
}

describe('RawProjectSchema', () => {
  it('accepts a valid project', () => {
    const result = RawProjectSchema.safeParse(validRaw());
    expect(result.success).toBe(true);
  });

  it('rejects an unsupported version', () => {
    const result = RawProjectSchema.safeParse({
      ...validRaw(),
      version: 2,
    });
    expect(result.success).toBe(false);
  });

  it('rejects invalid extensions', () => {
    for (const extension of ['.ts', 'TS', 't*', 't s']) {
      const result = RawProjectSchema.safeParse({
        ...validRaw(),
        'file-extensions': [extension],
      });
      expect(result.success, extension).toBe(false);
    }
  });

  it('accepts a legacy none tag so normalization can strip it', () => {
    const raw = validRaw();
    raw.perspectives[0]!.tags.unshift({
      id: 'none',
      meaning: 'No Tag',
      color: '#00000000',
    });
    expect(RawProjectSchema.safeParse(raw).success).toBe(true);
  });

  it('rejects invalid colors', () => {
    const raw = validRaw();
    raw.perspectives[0]!.tags[0]!.color = '#12345';
    const result = RawProjectSchema.safeParse(raw);
    expect(result.success).toBe(false);
  });

  it('rejects unknown fields', () => {
    const result = RawProjectSchema.safeParse({
      ...validRaw(),
      extra: true,
    });
    expect(result.success).toBe(false);
  });

  it('formats issues with their paths', () => {
    const result = RawProjectSchema.safeParse({
      ...validRaw(),
      version: 2,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(formatSchemaError(result.error)).toContain('version');
    }
  });
});

describe('migrate', () => {
  it('accepts version 1', () => {
    const raw = validRaw();
    expect(migrate(raw)).toBe(raw);
  });

  it('rejects a document created by a newer version', () => {
    expect(() => migrate({ version: 2 })).toThrow(ConfigParseError);
    expect(() => migrate({ version: 2 })).toThrow(/newer version/);
  });

  it('rejects a missing or invalid version', () => {
    expect(() => migrate({})).toThrow(ConfigParseError);
    expect(() => migrate({ version: '1' })).toThrow(ConfigParseError);
    expect(() => migrate(null)).toThrow(ConfigParseError);
  });
});
