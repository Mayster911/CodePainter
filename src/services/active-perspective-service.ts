import * as vscode from 'vscode';
import type { Perspective } from '../core/types';
import type { ProjectStore } from './project-store';

const STORAGE_KEY = 'codepainter.activePerspective';

/**
 * Tracks the active perspective and restores it from workspace state on
 * startup. A saved id is kept until a project is loaded, then validated.
 */
export class ActivePerspectiveService implements vscode.Disposable {
  private activeId: string | undefined;
  private readonly changeEmitter = new vscode.EventEmitter<
    string | undefined
  >();
  private readonly storeSubscription: { dispose(): void };

  readonly onDidChange = this.changeEmitter.event;

  constructor(
    private readonly memento: vscode.Memento,
    private readonly store: ProjectStore,
  ) {
    const saved = memento.get<string>(STORAGE_KEY);
    if (typeof saved === 'string' && saved.length > 0) {
      this.activeId = saved;
    }
    this.storeSubscription = store.onDidChange(() => this.reconcile());
    this.reconcile();
  }

  getActivePerspectiveId(): string | undefined {
    return this.activeId;
  }

  getActivePerspective(): Perspective | undefined {
    const id = this.activeId;
    return id === undefined ? undefined : this.store.getPerspective(id);
  }

  setActivePerspective(id: string | undefined): void {
    const next =
      id !== undefined && this.store.getPerspective(id) !== undefined
        ? id
        : undefined;
    if (next === this.activeId) {
      return;
    }
    this.activeId = next;
    void this.memento.update(STORAGE_KEY, next ?? null);
    this.changeEmitter.fire(next);
  }

  private reconcile(): void {
    const project = this.store.getProject();
    if (project === null) {
      // Keep the saved id until the project loads so startup restores it.
      return;
    }
    if (
      this.activeId !== undefined &&
      this.store.getPerspective(this.activeId) === undefined
    ) {
      this.setActivePerspective(undefined);
    }
  }

  dispose(): void {
    this.storeSubscription.dispose();
    this.changeEmitter.dispose();
  }
}
