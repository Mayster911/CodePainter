import type {
  Perspective,
  Project,
  StoredRun,
} from '../core/types';
import {
  normalizeStoredRuns,
  storedRunsEqual,
  type StoredRunNormalizeOptions,
} from '../model/normalize';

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
    return this.getPerspective(perspectiveId)?.files.get(path) ?? [];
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
    const current = perspective.files.get(path) ?? [];
    if (storedRunsEqual(current, normalized)) {
      return false;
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
