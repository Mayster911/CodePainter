import { describe, expect, it } from 'vitest';
import type { StoredRun } from '../../src/core/types';
import { ProjectError } from '../../src/model/errors';
import {
  normalizeProject,
  normalizeRelativePath,
  normalizeStoredRuns,
} from '../../src/model/normalize';
import type { RawProject } from '../../src/model/schema';

const PERSPECTIVE_ID = '0f0a6f0e-6a2b-4c4e-9a2e-6a2b4c4e9a2e';
const TAG_A = '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b';
const TAG_B = '9a2b3c4d-5e6f-4a70-8b8c-9d0e1f2a3b4c';

function rawProject(): RawProject {
  return {
    version: 1,
    'file-extensions': ['ts'],
    perspectives: [
      {
        id: PERSPECTIVE_ID,
        name: 'Review',
        tags: [
          { id: TAG_A, meaning: 'Reviewed', color: '#5CB85C80' },
          { id: TAG_B, meaning: 'Not reviewed', color: '#D9534F80' },
        ],
        'allowed-tag-overlaps': [],
        files: {},
      },
    ],
  };
}

function normalize(
  raw: RawProject,
  caseInsensitivePaths = false,
) {
  return normalizeProject(raw, { caseInsensitivePaths });
}

function run(tagId: string, start: number, end: number): StoredRun {
  return {
    tagId,
    start: { line: 1, column: start },
    end: { line: 1, column: end },
  };
}

describe('normalizeProject', () => {
  it('leaves a canonical project unchanged', () => {
    const result = normalize(rawProject());
    expect(result.changed).toBe(false);
    expect(result.project.perspectives[0]!.tags[0]).toEqual({
      id: 'none',
      meaning: 'No Tag',
      color: '#00000000',
    });
  });

  it('injects the reserved none tag without marking the project changed', () => {
    const result = normalize(rawProject());
    expect(result.changed).toBe(false);
    expect(result.project.perspectives[0]!.tags[0]!.id).toBe('none');
  });

  it('strips a persisted none tag and marks the project changed', () => {
    const raw = rawProject();
    raw.perspectives[0]!.tags = [
      { id: 'none', meaning: 'Eraser', color: '#FFFFFFFF' },
      ...raw.perspectives[0]!.tags,
    ];
    const result = normalize(raw);
    expect(result.changed).toBe(true);
    expect(result.project.perspectives[0]!.tags[0]).toEqual({
      id: 'none',
      meaning: 'No Tag',
      color: '#00000000',
    });
    expect(result.project.perspectives[0]!.tags).toHaveLength(3);
  });

  it('rejects duplicate perspective ids', () => {
    const raw = rawProject();
    raw.perspectives.push(structuredClone(raw.perspectives[0]!));
    expect(() => normalize(raw)).toThrow(ProjectError);
    expect(() => normalize(raw)).toThrow(/Duplicate perspective id/);
  });

  it('rejects duplicate perspective names case-insensitively', () => {
    const raw = rawProject();
    raw.perspectives.push({
      ...structuredClone(raw.perspectives[0]!),
      id: '11111111-1111-4111-8111-111111111111',
      name: 'review',
    });
    expect(() => normalize(raw)).toThrow(/Duplicate perspective name/);
  });

  it('rejects duplicate tag ids', () => {
    const raw = rawProject();
    raw.perspectives[0]!.tags.push({
      id: TAG_A,
      meaning: 'Other',
      color: '#11111111',
    });
    expect(() => normalize(raw)).toThrow(/duplicate tag id/);
  });

  it('rejects duplicate tag meanings case-insensitively', () => {
    const raw = rawProject();
    raw.perspectives[0]!.tags[1]!.meaning = 'reviewed';
    expect(() => normalize(raw)).toThrow(/duplicate tag meaning/);
  });

  it('rejects invalid overlap references', () => {
    const raw = rawProject();
    raw.perspectives[0]!['allowed-tag-overlaps'] = [
      [TAG_A, '11111111-1111-4111-8111-111111111111'],
    ];
    expect(() => normalize(raw)).toThrow(/unknown tag/);
  });

  it('rejects overlaps involving none', () => {
    const raw = rawProject();
    raw.perspectives[0]!['allowed-tag-overlaps'] = [['none', TAG_A]];
    expect(() => normalize(raw)).toThrow(/involving "none"/);
  });

  it('canonicalizes allowed overlap pairs', () => {
    const raw = rawProject();
    raw.perspectives[0]!['allowed-tag-overlaps'] = [[TAG_B, TAG_A]];
    const result = normalize(raw);
    expect(result.changed).toBe(true);
    expect(result.project.perspectives[0]!.allowedTagOverlaps).toEqual([
      { a: TAG_A, b: TAG_B },
    ]);
  });

  it('rejects disallowed overlaps', () => {
    const raw = rawProject();
    raw.perspectives[0]!.files = {
      'src/a.ts': {
        runs: [
          { tag: TAG_A, start: { line: 1, column: 1 }, end: { line: 1, column: 5 } },
          { tag: TAG_B, start: { line: 1, column: 3 }, end: { line: 1, column: 6 } },
        ],
      },
    };
    expect(() => normalize(raw)).toThrow(/Disallowed overlap/);
  });

  it('keeps allowed overlaps', () => {
    const raw = rawProject();
    raw.perspectives[0]!['allowed-tag-overlaps'] = [[TAG_A, TAG_B]];
    raw.perspectives[0]!.files = {
      'src/a.ts': {
        runs: [
          { tag: TAG_A, start: { line: 1, column: 1 }, end: { line: 1, column: 5 } },
          { tag: TAG_B, start: { line: 1, column: 3 }, end: { line: 1, column: 6 } },
        ],
      },
    };
    const result = normalize(raw);
    expect(result.project.perspectives[0]!.files.get('src/a.ts')).toHaveLength(2);
  });

  it('merges and sorts same-tag runs', () => {
    const raw = rawProject();
    raw.perspectives[0]!.files = {
      'src/a.ts': {
        runs: [
          { tag: TAG_A, start: { line: 1, column: 4 }, end: { line: 1, column: 6 } },
          { tag: TAG_A, start: { line: 1, column: 1 }, end: { line: 1, column: 3 } },
        ],
      },
    };
    const result = normalize(raw);
    expect(result.changed).toBe(true);
    expect(result.project.perspectives[0]!.files.get('src/a.ts')).toEqual([
      run(TAG_A, 1, 6),
    ]);
  });

  it('rejects unknown run tags', () => {
    const raw = rawProject();
    raw.perspectives[0]!.files = {
      'src/a.ts': {
        runs: [
          {
            tag: '11111111-1111-4111-8111-111111111111',
            start: { line: 1, column: 1 },
            end: { line: 1, column: 2 },
          },
        ],
      },
    };
    expect(() => normalize(raw)).toThrow(/unknown or reserved tag/);
  });

  it('rejects none runs', () => {
    const raw = rawProject();
    raw.perspectives[0]!.files = {
      'src/a.ts': {
        runs: [
          {
            tag: 'none',
            start: { line: 1, column: 1 },
            end: { line: 1, column: 2 },
          },
        ],
      },
    };
    expect(() => normalize(raw)).toThrow(/unknown or reserved tag/);
  });

  it('rejects reversed runs', () => {
    const raw = rawProject();
    raw.perspectives[0]!.files = {
      'src/a.ts': {
        runs: [
          {
            tag: TAG_A,
            start: { line: 2, column: 2 },
            end: { line: 1, column: 1 },
          },
        ],
      },
    };
    expect(() => normalize(raw)).toThrow(/reversed range/);
  });

  it('normalizes paths and removes empty files', () => {
    const raw = rawProject();
    raw.perspectives[0]!.files = {
      'src\\nested\\a.ts': {
        runs: [
          { tag: TAG_A, start: { line: 1, column: 1 }, end: { line: 1, column: 2 } },
        ],
      },
      './empty.ts': { runs: [] },
    };
    const result = normalize(raw);
    expect(result.changed).toBe(true);
    expect([...result.project.perspectives[0]!.files.keys()]).toEqual([
      'src/nested/a.ts',
    ]);
  });

  it('rejects paths that escape the root', () => {
    const raw = rawProject();
    raw.perspectives[0]!.files = {
      '../a.ts': { runs: [] },
    };
    expect(() => normalize(raw)).toThrow(/escapes the project root/);
  });

  it('rejects case-only duplicate paths on case-insensitive file systems', () => {
    const raw = rawProject();
    raw.perspectives[0]!.files = {
      'src/a.ts': {
        runs: [
          { tag: TAG_A, start: { line: 1, column: 1 }, end: { line: 1, column: 2 } },
        ],
      },
      'src/A.ts': {
        runs: [
          { tag: TAG_A, start: { line: 2, column: 1 }, end: { line: 2, column: 2 } },
        ],
      },
    };
    expect(() => normalize(raw, true)).toThrow(/differ only by case/);
    expect(() => normalize(raw, false)).not.toThrow();
  });

  it('deduplicates extensions', () => {
    const raw = rawProject();
    raw['file-extensions'] = ['ts', 'ts', 'js'];
    const result = normalize(raw);
    expect(result.changed).toBe(true);
    expect(result.project.fileExtensions).toEqual(['ts', 'js']);
  });
});

describe('normalizeRelativePath', () => {
  it('normalizes separators and dot segments', () => {
    expect(normalizeRelativePath('src\\nested\\a.ts')).toBe('src/nested/a.ts');
    expect(normalizeRelativePath('./src/./a.ts')).toBe('src/a.ts');
    expect(normalizeRelativePath('src/../a.ts')).toBe('a.ts');
  });

  it('rejects absolute and escaping paths', () => {
    expect(() => normalizeRelativePath('/a.ts')).toThrow(ProjectError);
    expect(() => normalizeRelativePath('C:\\a.ts')).toThrow(ProjectError);
    expect(() => normalizeRelativePath('../a.ts')).toThrow(ProjectError);
    expect(() => normalizeRelativePath('./')).toThrow(ProjectError);
  });
});

describe('normalizeStoredRuns', () => {
  it('merges overlapping and same-line adjacent runs', () => {
    expect(
      normalizeStoredRuns([
        run(TAG_A, 1, 4),
        run(TAG_A, 3, 6),
        run(TAG_A, 7, 8),
      ]),
    ).toEqual([run(TAG_A, 1, 8)]);
  });

  it('merges line-end to next-line-start only with line lengths', () => {
    const runs: StoredRun[] = [
      {
        tagId: TAG_A,
        start: { line: 1, column: 1 },
        end: { line: 1, column: 5 },
      },
      {
        tagId: TAG_A,
        start: { line: 2, column: 1 },
        end: { line: 2, column: 3 },
      },
    ];

    expect(normalizeStoredRuns(runs)).toEqual(runs);
    expect(
      normalizeStoredRuns(runs, { lineLength: () => 5 }),
    ).toEqual([
      {
        tagId: TAG_A,
        start: { line: 1, column: 1 },
        end: { line: 2, column: 3 },
      },
    ]);
  });

  it('does not merge across unpainted text', () => {
    const runs: StoredRun[] = [
      {
        tagId: TAG_A,
        start: { line: 1, column: 1 },
        end: { line: 1, column: 3 },
      },
      {
        tagId: TAG_A,
        start: { line: 2, column: 1 },
        end: { line: 2, column: 3 },
      },
    ];
    expect(normalizeStoredRuns(runs, { lineLength: () => 5 })).toEqual(runs);
  });

  it('keeps different tags separate', () => {
    expect(
      normalizeStoredRuns([run(TAG_A, 1, 5), run(TAG_B, 1, 5)]),
    ).toHaveLength(2);
  });
});
