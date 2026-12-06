import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { normalizeProject } from '../../src/model/normalize';
import { RawProjectSchema, type RawProject } from '../../src/model/schema';
import { projectToRaw, serializeProject } from '../../src/model/serialize';

const PERSPECTIVE_ID = '0f0a6f0e-6a2b-4c4e-9a2e-6a2b4c4e9a2e';
const TAG_A = '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b';
const TAG_B = '9a2b3c4d-5e6f-4a70-8b8c-9d0e1f2a3b4c';

function rawProject(): RawProject {
  return {
    version: 1,
    'file-extensions': ['ts', 'md'],
    perspectives: [
      {
        id: PERSPECTIVE_ID,
        name: 'Review',
        tags: [
          { id: TAG_A, meaning: 'Reviewed', color: '#5CB85C80' },
          { id: TAG_B, meaning: 'Not reviewed', color: '#D9534F80' },
        ],
        'allowed-tag-overlaps': [[TAG_A, TAG_B]],
        files: {
          'z.ts': {
            runs: [
              { tag: TAG_B, start: { line: 2, column: 1 }, end: { line: 2, column: 3 } },
              { tag: TAG_A, start: { line: 1, column: 2 }, end: { line: 1, column: 4 } },
            ],
          },
          'a.ts': {
            runs: [
              { tag: TAG_A, start: { line: 1, column: 1 }, end: { line: 1, column: 2 } },
            ],
          },
        },
      },
    ],
  };
}

function load(raw: RawProject) {
  return normalizeProject(raw, { caseInsensitivePaths: false }).project;
}

describe('serializeProject', () => {
  it('round-trips deterministically', () => {
    const text = serializeProject(load(rawProject()));
    const parsed = RawProjectSchema.parse(parse(text));
    const second = serializeProject(load(parsed));
    expect(second).toBe(text);
  });

  it('never serializes the reserved none tag', () => {
    const raw = rawProject();
    raw.perspectives[0]!.tags = [
      { id: 'none', meaning: 'No Tag', color: '#00000000' },
      ...raw.perspectives[0]!.tags,
    ];
    const text = serializeProject(load(raw));
    const parsed = RawProjectSchema.parse(parse(text));
    expect(parsed.perspectives[0]!.tags.map((tag) => tag.id)).toEqual([
      TAG_A,
      TAG_B,
    ]);
    expect(text).not.toContain('none');
    expect(text).not.toContain('No Tag');
  });

  it('sorts file keys and runs', () => {
    const text = serializeProject(load(rawProject()));
    const parsed = RawProjectSchema.parse(parse(text));
    const perspective = parsed.perspectives[0]!;
    expect(Object.keys(perspective.files)).toEqual(['a.ts', 'z.ts']);
    expect(perspective.files['z.ts']!.runs.map((run) => run.tag)).toEqual([
      TAG_A,
      TAG_B,
    ]);
  });

  it('writes the canonical field order and quoted colors', () => {
    const text = serializeProject(load(rawProject()));
    expect(text.startsWith('version: 1\nfile-extensions:\n')).toBe(true);
    expect(text).toContain('color: "#5CB85C80"');
    expect(text).toContain('allowed-tag-overlaps:');
    expect(text).toContain('files:\n');
  });

  it('omits empty file entries and writes an empty map', () => {
    const raw = rawProject();
    raw.perspectives[0]!.files = {};
    const text = serializeProject(load(raw));
    expect(text).toContain('files: {}\n');
    expect(text).not.toContain('runs: []');
  });

  it('produces the same plain object order as the serializer', () => {
    const project = load(rawProject());
    const raw = projectToRaw(project);
    expect(Object.keys(raw)).toEqual([
      'version',
      'file-extensions',
      'perspectives',
    ]);
    expect(Object.keys(raw.perspectives[0]!)).toEqual([
      'id',
      'name',
      'tags',
      'allowed-tag-overlaps',
      'files',
    ]);
  });
});
