import * as vscode from 'vscode';
import { NONE_TAG, type Perspective, type Tag } from '../core/types';
import type { ActivePerspectiveService } from './active-perspective-service';
import type { ProjectStore } from './project-store';

const STORAGE_KEY = 'codepainter.activeTags';

/**
 * Tracks the active tag per perspective. The last-used tag is persisted in
 * workspace state; when it is unavailable the first non-`none` tag is used.
 */
export class ActiveTagService implements vscode.Disposable {
  private readonly byPerspective = new Map<string, string>();
  private activePerspectiveId: string | undefined;
  private activeTagId: string | undefined;
  private readonly changeEmitter = new vscode.EventEmitter<
    string | undefined
  >();
  private readonly disposables: { dispose(): void }[] = [];

  readonly onDidChange = this.changeEmitter.event;

  constructor(
    private readonly memento: vscode.Memento,
    private readonly store: ProjectStore,
    private readonly activePerspective: ActivePerspectiveService,
  ) {
    const saved = memento.get<Record<string, unknown>>(STORAGE_KEY);
    if (saved !== undefined && saved !== null && typeof saved === 'object') {
      for (const [perspectiveId, tagId] of Object.entries(saved)) {
        if (typeof tagId === 'string') {
          this.byPerspective.set(perspectiveId, tagId);
        }
      }
    }

    this.disposables.push(
      activePerspective.onDidChange(() => this.sync()),
      store.onDidChange(() => this.sync()),
    );
    this.sync();
  }

  getActiveTagId(): string | undefined {
    return this.activeTagId;
  }

  getActiveTag(): Tag | undefined {
    const perspective = this.activePerspective.getActivePerspective();
    const id = this.activeTagId;
    if (perspective === undefined || id === undefined) {
      return undefined;
    }
    return perspective.tags.find((tag) => tag.id === id);
  }

  setActiveTag(tagId: string): void {
    const perspective = this.activePerspective.getActivePerspective();
    if (
      perspective === undefined ||
      !perspective.tags.some((tag) => tag.id === tagId)
    ) {
      return;
    }

    this.activePerspectiveId = perspective.id;
    this.byPerspective.set(perspective.id, tagId);
    this.persist();
    this.setCurrent(tagId);
  }

  private sync(): void {
    const perspective = this.activePerspective.getActivePerspective();
    if (perspective === undefined) {
      this.activePerspectiveId = undefined;
      this.setCurrent(undefined);
      return;
    }

    if (this.activePerspectiveId !== perspective.id) {
      this.activePerspectiveId = perspective.id;
      this.setCurrent(
        this.resolveTag(
          perspective,
          this.byPerspective.get(perspective.id),
        ),
      );
      return;
    }

    if (!perspective.tags.some((tag) => tag.id === this.activeTagId)) {
      this.setCurrent(this.resolveTag(perspective, undefined));
    }
  }

  private resolveTag(
    perspective: Perspective,
    preferred: string | undefined,
  ): string | undefined {
    if (
      preferred !== undefined &&
      perspective.tags.some((tag) => tag.id === preferred)
    ) {
      return preferred;
    }
    const first = perspective.tags.find((tag) => tag.id !== NONE_TAG.id);
    return first?.id ?? perspective.tags[0]?.id;
  }

  private setCurrent(tagId: string | undefined): void {
    if (tagId === this.activeTagId) {
      return;
    }
    this.activeTagId = tagId;
    this.changeEmitter.fire(tagId);
  }

  private persist(): void {
    void this.memento.update(
      STORAGE_KEY,
      Object.fromEntries(this.byPerspective),
    );
  }

  dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.changeEmitter.dispose();
  }
}
