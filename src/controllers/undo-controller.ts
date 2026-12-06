import * as vscode from 'vscode';
import type { StoredRun } from '../core/types';
import { UndoStack } from '../core/undo';
import type { ActivePerspectiveService } from '../services/active-perspective-service';
import type { ProjectService } from '../services/project-service';
import type { ProjectChange, ProjectStore } from '../services/project-store';
import { ContextKeys } from '../shared/context-keys';

function keyFor(perspectiveId: string, path: string): string {
  return `${perspectiveId}\u0000${path}`;
}

function cloneRuns(runs: readonly StoredRun[]): StoredRun[] {
  return runs.map((run) => ({
    tagId: run.tagId,
    start: { ...run.start },
    end: { ...run.end },
  }));
}

/**
 * Per-perspective, per-file paint undo/redo stacks. The stack key is
 * `${perspectiveId}\0${relativePath}` and only the current file's availability
 * is mirrored into the `canUndoPaint`/`canRedoPaint` context keys.
 */
export class UndoController implements vscode.Disposable {
  private readonly stacks = new Map<string, UndoStack<StoredRun[]>>();
  private readonly changeEmitter = new vscode.EventEmitter<void>();
  private readonly disposables: vscode.Disposable[] = [];

  readonly onDidChange = this.changeEmitter.event;

  constructor(
    private readonly projectService: ProjectService,
    private readonly projectStore: ProjectStore,
    private readonly activePerspective: ActivePerspectiveService,
  ) {
    this.disposables.push(
      vscode.window.onDidChangeActiveTextEditor(() =>
        this.updateContextKeys(),
      ),
      activePerspective.onDidChange(() => this.updateContextKeys()),
      projectService.onDidChange(() => this.updateContextKeys()),
      projectStore.onDidChange((change) => this.handleStoreChange(change)),
    );
    this.updateContextKeys();
  }

  canUndo(perspectiveId: string, path: string): boolean {
    return this.stacks.get(keyFor(perspectiveId, path))?.canUndo ?? false;
  }

  canRedo(perspectiveId: string, path: string): boolean {
    return this.stacks.get(keyFor(perspectiveId, path))?.canRedo ?? false;
  }

  canUndoCurrent(): boolean {
    const target = this.currentTarget();
    return (
      target !== undefined && this.canUndo(target.perspectiveId, target.path)
    );
  }

  canRedoCurrent(): boolean {
    const target = this.currentTarget();
    return (
      target !== undefined && this.canRedo(target.perspectiveId, target.path)
    );
  }

  /** Record the state that existed before a committed paint operation. */
  record(
    perspectiveId: string,
    path: string,
    previous: readonly StoredRun[],
  ): void {
    this.stackFor(perspectiveId, path).push(cloneRuns(previous));
    this.updateContextKeys();
    this.changeEmitter.fire();
  }

  undo(
    perspectiveId: string,
    path: string,
    current: readonly StoredRun[],
  ): StoredRun[] | undefined {
    const previous = this.stackFor(perspectiveId, path).undo(
      cloneRuns(current),
    );
    this.updateContextKeys();
    this.changeEmitter.fire();
    return previous === undefined ? undefined : cloneRuns(previous);
  }

  redo(
    perspectiveId: string,
    path: string,
    current: readonly StoredRun[],
  ): StoredRun[] | undefined {
    const next = this.stackFor(perspectiveId, path).redo(cloneRuns(current));
    this.updateContextKeys();
    this.changeEmitter.fire();
    return next === undefined ? undefined : cloneRuns(next);
  }

  clearForPerspective(perspectiveId: string): void {
    const prefix = `${perspectiveId}\u0000`;
    let changed = false;
    for (const key of [...this.stacks.keys()]) {
      if (key.startsWith(prefix)) {
        this.stacks.delete(key);
        changed = true;
      }
    }
    if (changed) {
      this.updateContextKeys();
      this.changeEmitter.fire();
    }
  }

  clearAll(): void {
    if (this.stacks.size === 0) {
      return;
    }
    this.stacks.clear();
    this.updateContextKeys();
    this.changeEmitter.fire();
  }

  dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.stacks.clear();
    this.changeEmitter.dispose();
  }

  private stackFor(
    perspectiveId: string,
    path: string,
  ): UndoStack<StoredRun[]> {
    const key = keyFor(perspectiveId, path);
    let stack = this.stacks.get(key);
    if (stack === undefined) {
      stack = new UndoStack<StoredRun[]>();
      this.stacks.set(key, stack);
    }
    return stack;
  }

  private currentTarget():
    | { perspectiveId: string; path: string }
    | undefined {
    const editor = vscode.window.activeTextEditor;
    if (
      editor === undefined ||
      !this.projectService.isEligibleDocument(editor.document)
    ) {
      return undefined;
    }
    const perspective = this.activePerspective.getActivePerspective();
    if (perspective === undefined) {
      return undefined;
    }
    const path = this.projectService.relativePath(editor.document.uri);
    if (path === null) {
      return undefined;
    }
    return { perspectiveId: perspective.id, path };
  }

  private updateContextKeys(): void {
    const canUndo = this.canUndoCurrent();
    const canRedo = this.canRedoCurrent();
    void Promise.all([
      vscode.commands.executeCommand(
        'setContext',
        ContextKeys.canUndoPaint,
        canUndo,
      ),
      vscode.commands.executeCommand(
        'setContext',
        ContextKeys.canRedoPaint,
        canRedo,
      ),
    ]).catch(() => {
      // The host may be shutting down.
    });
  }

  private handleStoreChange(change: ProjectChange): void {
    if (
      change.source === 'load' ||
      change.source === 'clear' ||
      change.source === 'bulk'
    ) {
      this.clearAll();
      return;
    }

    if (change.source === 'structural') {
      if (change.perspectiveId !== undefined) {
        this.clearForPerspective(change.perspectiveId);
      } else {
        this.clearAll();
      }
      return;
    }

    this.updateContextKeys();
  }
}
