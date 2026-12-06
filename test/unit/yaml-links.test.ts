import { describe, expect, it } from 'vitest';
import { buildYamlLinks } from '../../src/model/yaml-links';

const CONFIG = `version: 1
file-extensions:
  - ts
perspectives:
  - id: a0a0a0a0-aaaa-4aaa-8aaa-aaaaaaaaaaaa
    name: Review
    tags:
      - id: 1a1a1a1a-1111-4111-8111-111111111111
        meaning: Reviewed
        color: "#5CB85C80"
    allowed-tag-overlaps: []
    files:
      src/a.ts:
        runs:
          - tag: 1a1a1a1a-1111-4111-8111-111111111111
            start: { line: 1, column: 1 }
            end: { line: 1, column: 5 }
`;

describe('buildYamlLinks', () => {
  it('links file paths and run blocks', () => {
    const links = buildYamlLinks(CONFIG);
    expect(links).toHaveLength(2);

    const file = links.find((link) => link.kind === 'file');
    expect(file).toBeDefined();
    expect(file?.path).toBe('src/a.ts');
    expect(CONFIG.slice(file!.start, file!.end)).toBe('src/a.ts');

    const run = links.find((link) => link.kind === 'run');
    expect(run).toBeDefined();
    expect(run?.path).toBe('src/a.ts');
    const slice = CONFIG.slice(run!.start, run!.end);
    expect(slice.startsWith('start:')).toBe(true);
    expect(slice).toContain('end:');
    expect(slice.trimEnd().endsWith('}')).toBe(true);
    if (run?.kind === 'run') {
      expect(run.runStart).toEqual({ line: 1, column: 1 });
      expect(run.runEnd).toEqual({ line: 1, column: 5 });
    }
  });

  it('returns no links for invalid YAML', () => {
    expect(buildYamlLinks('version: [\n')).toEqual([]);
  });

  it('handles block-style positions', () => {
    const text = `perspectives:
  - files:
      src/b.ts:
        runs:
          - tag: t
            start:
              line: 1
              column: 1
            end:
              line: 2
              column: 3
`;
    const links = buildYamlLinks(text);
    expect(links).toHaveLength(2);
    const run = links.find((link) => link.kind === 'run');
    expect(run?.kind).toBe('run');
    if (run?.kind === 'run') {
      expect(run.runStart).toEqual({ line: 1, column: 1 });
      expect(run.runEnd).toEqual({ line: 2, column: 3 });
      const slice = text.slice(run.start, run.end);
      expect(slice.startsWith('start:')).toBe(true);
      expect(slice.trimEnd().endsWith('3')).toBe(true);
    }
  });

  it('returns no links when the expected shape is missing', () => {
    expect(buildYamlLinks('version: 1\n')).toEqual([]);
    expect(buildYamlLinks('perspectives: []\n')).toEqual([]);
  });
});
