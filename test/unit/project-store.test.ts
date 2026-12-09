import { describe, expect, it } from 'vitest';
import { NONE_TAG, type Project, type StoredRun } from '../../src/core/types';
import {
  ProjectStore,
  type ProjectChange,
} from '../../src/services/project-store';

const PERSPECTIVE_ID = 'p1';
const TAG_ID = 'tag-a';

function project(): Project {
  return {
    version: 1,
    fileExtensions: ['ts'],
    perspectives: [
      {
        id: PERSPECTIVE_ID,
        name: 'Review',
        tags: [
          { ...NONE_TAG },
          { id: TAG_ID, meaning: 'Reviewed', color: '#5CB85C80' },
        ],
        allowedTagOverlaps: [],
        files: new Map(),
      },
    ],
  };
}

function run(start: number, end: number): StoredRun {
  return {
    tagId: TAG_ID,
    start: { line: 1, column: start },
    end: { line: 1, column: end },
  };
}

describe('ProjectStore', () => {
  it('stores the loaded project and reports dirty state', () => {
    const store = new ProjectStore();
    store.setProject(project(), false);
    expect(store.getProject()).not.toBeNull();
    expect(store.isDirty()).toBe(false);
    expect(store.getPerspective(PERSPECTIVE_ID)?.name).toBe('Review');
    expect(store.getRuns(PERSPECTIVE_ID, 'a.ts')).toEqual([]);
  });

  it('sets runs, marks dirty, and emits a change', () => {
    const store = new ProjectStore();
    store.setProject(project(), false);
    const changes: ProjectChange[] = [];
    store.onDidChange((change) => changes.push(change));

    expect(
      store.setRuns(PERSPECTIVE_ID, 'a.ts', [run(1, 3)], 'paint'),
    ).toBe(true);
    expect(store.getRuns(PERSPECTIVE_ID, 'a.ts')).toEqual([run(1, 3)]);
    expect(store.isDirty()).toBe(true);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      source: 'paint',
      perspectiveId: PERSPECTIVE_ID,
      path: 'a.ts',
    });
  });

  it('does nothing when the normalized runs are unchanged', () => {
    const store = new ProjectStore();
    store.setProject(project(), false);
    store.setRuns(PERSPECTIVE_ID, 'a.ts', [run(1, 3)], 'paint');
    store.markSaved();

    const changes: ProjectChange[] = [];
    store.onDidChange((change) => changes.push(change));
    expect(
      store.setRuns(PERSPECTIVE_ID, 'a.ts', [run(1, 3)], 'paint'),
    ).toBe(false);
    expect(store.isDirty()).toBe(false);
    expect(changes).toHaveLength(0);
  });

  it('normalizes same-tag runs before storing them', () => {
    const store = new ProjectStore();
    store.setProject(project(), false);
    store.setRuns(
      PERSPECTIVE_ID,
      'a.ts',
      [run(1, 3), run(4, 6)],
      'paint',
    );
    expect(store.getRuns(PERSPECTIVE_ID, 'a.ts')).toEqual([run(1, 6)]);
  });

  it('removes a file entry when all runs are erased', () => {
    const store = new ProjectStore();
    store.setProject(project(), false);
    store.setRuns(PERSPECTIVE_ID, 'a.ts', [run(1, 3)], 'paint');
    store.setRuns(PERSPECTIVE_ID, 'a.ts', [], 'paint');
    expect(store.getPerspective(PERSPECTIVE_ID)?.files.has('a.ts')).toBe(false);
  });

  it('mutates a cloned perspective and marks the project dirty', () => {
    const store = new ProjectStore();
    store.setProject(project(), false);
    store.updatePerspective(PERSPECTIVE_ID, (draft) => {
      draft.name = 'Changed';
    });
    expect(store.getPerspective(PERSPECTIVE_ID)?.name).toBe('Changed');
    expect(store.isDirty()).toBe(true);
  });

  it('clears dirty state on markSaved and resets on clear', () => {
    const store = new ProjectStore();
    store.setProject(project(), true);
    expect(store.isDirty()).toBe(true);
    store.markSaved();
    expect(store.isDirty()).toBe(false);
    store.clear();
    expect(store.getProject()).toBeNull();
    expect(store.isDirty()).toBe(false);
  });

  it('moves runs to the new path in every perspective', () => {
    const loaded = project();
    loaded.perspectives.push({
      ...loaded.perspectives[0]!,
      id: 'p2',
      name: 'Second',
      files: new Map(),
    });
    const store = new ProjectStore();
    store.setProject(loaded, false);
    store.setRuns(PERSPECTIVE_ID, 'a.ts', [run(1, 3)], 'paint');
    store.setRuns('p2', 'a.ts', [run(2, 4)], 'paint');
    store.markSaved();

    expect(store.moveRuns('a.ts', 'b.ts', 'structural', true)).toBe(true);
    expect(store.getRuns(PERSPECTIVE_ID, 'a.ts')).toEqual([]);
    expect(store.getRuns(PERSPECTIVE_ID, 'b.ts')).toEqual([run(1, 3)]);
    expect(store.getRuns('p2', 'b.ts')).toEqual([run(2, 4)]);
    expect(store.isDirty()).toBe(true);
  });

  it('removes runs for a deleted file in every perspective', () => {
    const loaded = project();
    loaded.perspectives.push({
      ...loaded.perspectives[0]!,
      id: 'p2',
      name: 'Second',
      files: new Map(),
    });
    const store = new ProjectStore();
    store.setProject(loaded, false);
    store.setRuns(PERSPECTIVE_ID, 'a.ts', [run(1, 3)], 'paint');
    store.setRuns('p2', 'a.ts', [run(2, 4)], 'paint');
    store.markSaved();

    expect(store.removeRuns('a.ts', 'structural', true)).toBe(true);
    expect(store.getRuns(PERSPECTIVE_ID, 'a.ts')).toEqual([]);
    expect(store.getRuns('p2', 'a.ts')).toEqual([]);
    expect(store.isDirty()).toBe(true);
  });

  it('does nothing when moving or removing an unknown path', () => {
    const store = new ProjectStore();
    store.setProject(project(), false);
    expect(store.moveRuns('missing.ts', 'other.ts', 'structural', true)).toBe(
      false,
    );
    expect(store.removeRuns('missing.ts', 'structural', true)).toBe(false);
    expect(store.isDirty()).toBe(false);
  });

  it('matches rename paths case-insensitively when asked', () => {
    const store = new ProjectStore();
    store.setProject(project(), false);
    store.setRuns(PERSPECTIVE_ID, 'src/a.ts', [run(1, 3)], 'paint');
    store.markSaved();

    expect(store.moveRuns('SRC/A.TS', 'src/B.ts', 'structural', true)).toBe(
      true,
    );
    expect(store.getRuns(PERSPECTIVE_ID, 'src/B.ts')).toEqual([run(1, 3)]);
  });

  it('replaces file extensions, deduplicates, and emits a structural change', () => {
    const store = new ProjectStore();
    store.setProject(project(), false);
    const changes: ProjectChange[] = [];
    store.onDidChange((change) => changes.push(change));

    expect(store.setFileExtensions(['ts', 'py', 'ts'])).toBe(true);
    expect(store.getProject()?.fileExtensions).toEqual(['ts', 'py']);
    expect(store.isDirty()).toBe(true);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ source: 'structural' });

    store.markSaved();
    expect(store.setFileExtensions(['ts', 'py'])).toBe(false);
    expect(store.isDirty()).toBe(false);
  });

  it('throws when setting file extensions without a project', () => {
    const store = new ProjectStore();
    expect(() => store.setFileExtensions(['ts'])).toThrow(/No project/);
  });

  it('prunes stored files in every perspective and reports removed runs', () => {
    const loaded = project();
    loaded.perspectives.push({
      ...loaded.perspectives[0]!,
      id: 'p2',
      name: 'Second',
      files: new Map(),
    });
    const store = new ProjectStore();
    store.setProject(loaded, false);
    store.setRuns(PERSPECTIVE_ID, 'keep.ts', [run(1, 3)], 'paint');
    store.setRuns(PERSPECTIVE_ID, 'gone.ts', [run(1, 3), run(5, 6)], 'paint');
    store.setRuns('p2', 'gone.ts', [run(2, 4)], 'paint');
    store.markSaved();
    const changes: ProjectChange[] = [];
    store.onDidChange((change) => changes.push(change));

    expect(store.pruneFiles(new Set(['gone.ts']), true)).toBe(3);
    expect(store.getRuns(PERSPECTIVE_ID, 'gone.ts')).toEqual([]);
    expect(store.getRuns('p2', 'gone.ts')).toEqual([]);
    expect(store.getRuns(PERSPECTIVE_ID, 'keep.ts')).toEqual([run(1, 3)]);
    expect(store.isDirty()).toBe(true);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ source: 'structural' });
  });

  it('matches pruned paths case-insensitively when asked', () => {
    const store = new ProjectStore();
    store.setProject(project(), false);
    store.setRuns(PERSPECTIVE_ID, 'src/a.ts', [run(1, 3)], 'paint');
    store.markSaved();

    expect(store.pruneFiles(new Set(['SRC/A.TS']), true)).toBe(1);
    expect(store.getRuns(PERSPECTIVE_ID, 'src/a.ts')).toEqual([]);
  });

  it('does nothing when pruning unknown files', () => {
    const store = new ProjectStore();
    store.setProject(project(), false);
    const changes: ProjectChange[] = [];
    store.onDidChange((change) => changes.push(change));

    expect(store.pruneFiles(new Set(['missing.ts']), true)).toBe(0);
    expect(store.isDirty()).toBe(false);
    expect(changes).toHaveLength(0);
  });
});
