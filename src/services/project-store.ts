import type {
  Perspective,
  Project,
  StoredRun,
} from '../core/types';
import { findPathKey } from '../core/paths';
import {
  normalizeStoredRuns,
  storedRunsEqual,
  type StoredRunNormalizeOptions,
} from '../model/normalize';
import { isCaseInsensitivePlatform } from './path-eligibility';

export type ChangeSource =
  | 'load'
  | 'clear'
  | 'paint'
  | 'undo'
  | 'redo'
  | 'bulk'
  | 'edit'
  | 'structural'
  | 'save';

export interface ProjectChange {
  source: ChangeSource;
  revision: number;
  perspectiveId?: string;
  path?: string;
}

export interface StoreDisposable {
  dispose(): void;
}

function clonePerspective(perspective: Perspective): Perspective {
  return {
    id: perspective.id,
    name: perspective.name,
    tags: perspective.tags.map((tag) => ({ ...tag })),
    allowedTagOverlaps: perspective.allowedTagOverlaps.map((pair) => ({
      ...pair,
    })),
    files: new Map(
      [...perspective.files.entries()].map(([path, runs]) => [
        path,
        runs.map((run) => ({
          tagId: run.tagId,
          start: { ...run.start },
          end: { ...run.end },
        })),
      ]),
    ),
  };
}

/** In-memory source of truth for the loaded project. */
export class ProjectStore {
  private project: Project | null = null;
  private dirty = false;
  private revision = 0;
  private readonly listeners = new Set<(change: ProjectChange) => void>();

  getProject(): Project | null {
    return this.project;
  }

  getPerspective(id: string): Perspective | undefined {
    return this.project?.perspectives.find(
      (perspective) => perspective.id === id,
    );
  }

  getRuns(perspectiveId: string, path: string): StoredRun[] {
    const perspective = this.getPerspective(perspectiveId);
    if (perspective === undefined) {
      return [];
    }
    const key = findPathKey(
      perspective.files,
      path,
      isCaseInsensitivePlatform(),
    );
    return key === undefined ? [] : perspective.files.get(key) ?? [];
  }

  getRevision(): number {
    return this.revision;
  }

  isDirty(): boolean {
    return this.dirty;
  }

  /** Replace the whole project, used by load and clear. */
  setProject(
    project: Project | null,
    dirty: boolean,
    source: ChangeSource = 'load',
  ): void {
    this.project = project;
    this.dirty = dirty;
    this.emit(source);
  }

  /**
   * Replace one file's runs. Returns false when the normalized result is
   * identical to the current list, so callers can enforce the no-op rule.
   */
  setRuns(
    perspectiveId: string,
    path: string,
    runs: readonly StoredRun[],
    source: ChangeSource,
    options: StoredRunNormalizeOptions = {},
  ): boolean {
    const perspective = this.getPerspective(perspectiveId);
    if (perspective === undefined) {
      throw new Error(`Unknown perspective "${perspectiveId}".`);
    }

    const normalized = normalizeStoredRuns(runs, options);
    const caseInsensitive = isCaseInsensitivePlatform();
    const existingKey = findPathKey(
      perspective.files,
      path,
      caseInsensitive,
    );
    const current =
      existingKey === undefined
        ? []
        : perspective.files.get(existingKey) ?? [];
    if (storedRunsEqual(current, normalized)) {
      return false;
    }

    if (existingKey !== undefined && existingKey !== path) {
      perspective.files.delete(existingKey);
    }
    if (normalized.length === 0) {
      perspective.files.delete(path);
    } else {
      perspective.files.set(path, normalized);
    }
    this.dirty = true;
    this.emit(source, perspectiveId, path);
    return true;
  }

  /**
   * Move one file's runs to a new path in every perspective. Used by file
   * rename events. Returns true when at least one perspective changed.
   */
  moveRuns(
    oldPath: string,
    newPath: string,
    source: ChangeSource,
    caseInsensitive = isCaseInsensitivePlatform(),
  ): boolean {
    const project = this.project;
    if (project === null) {
      return false;
    }

    let changed = false;
    for (const perspective of project.perspectives) {
      const oldKey = findPathKey(
        perspective.files,
        oldPath,
        caseInsensitive,
      );
      if (oldKey === undefined) {
        continue;
      }

      const runs = perspective.files.get(oldKey) ?? [];
      perspective.files.delete(oldKey);
      const newKey = findPathKey(
        perspective.files,
        newPath,
        caseInsensitive,
      );
      if (newKey !== undefined) {
        const existing = perspective.files.get(newKey) ?? [];
        perspective.files.delete(newKey);
        perspective.files.set(
          newPath,
          normalizeStoredRuns([...existing, ...runs]),
        );
      } else {
        perspective.files.set(newPath, normalizeStoredRuns(runs));
      }
      changed = true;
    }

    if (changed) {
      this.dirty = true;
      this.emit(source);
    }
    return changed;
  }

  /**
   * Remove one file's runs from every perspective. Used by file delete events.
   * Returns true when at least one perspective changed.
   */
  removeRuns(
    path: string,
    source: ChangeSource,
    caseInsensitive = isCaseInsensitivePlatform(),
  ): boolean {
    const project = this.project;
    if (project === null) {
      return false;
    }

    let changed = false;
    for (const perspective of project.perspectives) {
      const key = findPathKey(perspective.files, path, caseInsensitive);
      if (key !== undefined) {
        perspective.files.delete(key);
        changed = true;
      }
    }

    if (changed) {
      this.dirty = true;
      this.emit(source);
    }
    return changed;
  }

  /**
   * Remove every stored entry whose path is in `paths`, used by the explicit
   * trim command. Returns the number of removed runs.
   */
  pruneFiles(
    paths: ReadonlySet<string>,
    caseInsensitive = isCaseInsensitivePlatform(),
  ): number {
    const project = this.project;
    if (project === null) {
      return 0;
    }

    let removedRuns = 0;
    let changed = false;
    for (const perspective of project.perspectives) {
      for (const path of paths) {
        const key = findPathKey(perspective.files, path, caseInsensitive);
        if (key === undefined) {
          continue;
        }
        removedRuns += perspective.files.get(key)?.length ?? 0;
        perspective.files.delete(key);
        changed = true;
      }
    }

    if (changed) {
      this.dirty = true;
      this.emit('structural');
    }
    return removedRuns;
  }

  /** Mutate a cloned perspective and mark the project dirty. */
  updatePerspective(
    id: string,
    mutate: (draft: Perspective) => void,
    source: ChangeSource = 'structural',
  ): void {
    const project = this.project;
    if (project === null) {
      throw new Error('No project is loaded.');
    }
    const index = project.perspectives.findIndex(
      (perspective) => perspective.id === id,
    );
    const existing = project.perspectives[index];
    if (index < 0 || existing === undefined) {
      throw new Error(`Unknown perspective "${id}".`);
    }

    const draft = clonePerspective(existing);
    mutate(draft);
    project.perspectives[index] = draft;
    this.dirty = true;
    this.emit(source, id);
  }

  /** Replace the project-wide allowed file extensions. */
  setFileExtensions(extensions: readonly string[]): boolean {
    const project = this.project;
    if (project === null) {
      throw new Error('No project is loaded.');
    }

    const next = [...new Set(extensions)];
    if (
      next.length === project.fileExtensions.length &&
      next.every(
        (extension, index) => extension === project.fileExtensions[index],
      )
    ) {
      return false;
    }

    project.fileExtensions = next;
    this.dirty = true;
    this.emit('structural');
    return true;
  }

  /** Add a perspective and mark the project dirty. */
  addPerspective(perspective: Perspective): void {
    const project = this.project;
    if (project === null) {
      throw new Error('No project is loaded.');
    }
    project.perspectives.push(perspective);
    this.dirty = true;
    this.emit('structural', perspective.id);
  }

  /** Remove a perspective and mark the project dirty. */
  removePerspective(id: string): boolean {
    const project = this.project;
    if (project === null) {
      return false;
    }
    const index = project.perspectives.findIndex(
      (perspective) => perspective.id === id,
    );
    if (index < 0) {
      return false;
    }
    project.perspectives.splice(index, 1);
    this.dirty = true;
    this.emit('structural', id);
    return true;
  }

  markSaved(): void {
    if (!this.dirty) {
      return;
    }
    this.dirty = false;
    this.emit('save');
  }

  clear(): void {
    if (this.project === null && !this.dirty) {
      return;
    }
    this.project = null;
    this.dirty = false;
    this.emit('clear');
  }

  onDidChange(listener: (change: ProjectChange) => void): StoreDisposable {
    this.listeners.add(listener);
    return {
      dispose: () => {
        this.listeners.delete(listener);
      },
    };
  }

  private emit(
    source: ChangeSource,
    perspectiveId?: string,
    path?: string,
  ): void {
    this.revision += 1;
    const change: ProjectChange = {
      source,
      revision: this.revision,
      perspectiveId,
      path,
    };
    for (const listener of [...this.listeners]) {
      listener(change);
    }
  }
}
