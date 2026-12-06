import * as vscode from 'vscode';
import type { DocumentRegistry } from '../adapters/vscode/document-registry';
import {
  EditTracker,
  type EditTrackerEvent,
} from '../adapters/vscode/edit-tracker';
import { mapRunsThroughChanges } from '../core/edit-mapping';
import {
  normalizeOffsetRuns,
  normalizeOffsetRunsLenient,
} from '../core/operations';
import {
  offsetRunsToStoredRuns,
  storedRunToOffsetRun,
} from '../core/positions';
import {
  NONE_TAG,
  pairKey,
  type OffsetRun,
  type Perspective,
  type StoredRun,
} from '../core/types';
import type { ProjectService } from '../services/project-service';
import type { ProjectStore } from '../services/project-store';
import type { SaveCoordinator } from '../services/save-coordinator';
import type { Logger } from '../shared/logging';

const SAVE_FLUSH_DELAY_MS = 200;

/**
 * Applies text edits to stored runs in every perspective and flushes the YAML
 * shortly after an eligible document is saved.
 */
export class EditTrackingController implements vscode.Disposable {
  private readonly tracker: EditTracker;
  private readonly saveListener: vscode.Disposable;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly projectService: ProjectService,
    private readonly projectStore: ProjectStore,
    private readonly registry: DocumentRegistry,
    private readonly saveCoordinator: SaveCoordinator,
    private readonly logger: Logger,
  ) {
    this.tracker = new EditTracker({
      isEligible: (document) =>
        this.projectService.isEligibleDocument(document),
      getSnapshot: (document) =>
        this.registry.getSnapshotForDocument(document),
      setSnapshot: (document, snapshot) =>
        this.registry.setSnapshot(document, snapshot),
      onEdit: (event) => this.onEdit(event),
    });

    this.saveListener = vscode.workspace.onDidSaveTextDocument((document) =>
      this.onDidSave(document),
    );

    this.logger.info(
      'Live edit tracking covers open eligible documents only; closed files are not updated by external editors.',
    );
  }

  private onEdit(event: EditTrackerEvent): void {
    const state = this.projectService.getState();
    if (state.kind !== 'ready') {
      return;
    }
    const path = this.projectService.relativePath(event.document.uri);
    if (path === null) {
      return;
    }

    if (event.next.text.length === 0) {
      this.clearRuns(path);
      return;
    }

    if (event.wholeFile) {
      if (this.hasAnyRuns(path)) {
        this.logger.warn(
          `Ignoring whole-file replacement of ${path}; painted ranges may be stale.`,
        );
        void vscode.window.showWarningMessage(
          `Code Painter: ${path} was replaced as a whole. Painted ranges may be stale.`,
        );
      }
      return;
    }

    for (const perspective of state.project.perspectives) {
      this.updatePerspectiveRuns(perspective, path, event);
    }
  }

  private updatePerspectiveRuns(
    perspective: Perspective,
    path: string,
    event: EditTrackerEvent,
  ): void {
    const knownTags = new Set(perspective.tags.map((tag) => tag.id));
    const stored = this.projectStore
      .getRuns(perspective.id, path)
      .filter(
        (run) =>
          run.tagId !== NONE_TAG.id && knownTags.has(run.tagId),
      );
    if (stored.length === 0) {
      return;
    }

    const offsetRuns: OffsetRun[] = [];
    for (const run of stored) {
      try {
        offsetRuns.push(storedRunToOffsetRun(event.previous, run));
      } catch {
        this.logger.warn(
          `Ignoring an out-of-bounds run in ${path} while tracking an edit.`,
        );
      }
    }
    if (offsetRuns.length === 0) {
      return;
    }

    const mapped = mapRunsThroughChanges(offsetRuns, event.changes);
    const allowed = new Set(
      perspective.allowedTagOverlaps.map((pair) =>
        pairKey(pair.a, pair.b),
      ),
    );

    let normalized: OffsetRun[];
    try {
      normalized = normalizeOffsetRuns(mapped, event.next, allowed);
    } catch (error) {
      this.logger.warn(
        `Edit produced disallowed overlaps in ${path}; dropping conflicting runs. ${String(error)}`,
      );
      normalized = normalizeOffsetRunsLenient(mapped, event.next, allowed);
    }

    let storedNext: StoredRun[];
    try {
      storedNext = offsetRunsToStoredRuns(event.next, normalized);
    } catch (error) {
      this.logger.warn(
        `Could not convert updated runs in ${path}: ${String(error)}`,
      );
      return;
    }

    this.projectStore.setRuns(perspective.id, path, storedNext, 'edit', {
      lineLength: (line) => {
        const start = event.next.lineStarts[line - 1];
        const end = event.next.lineEnds[line - 1];
        return start === undefined || end === undefined
          ? undefined
          : end - start;
      },
    });
  }

  private clearRuns(path: string): void {
    const project = this.projectStore.getProject();
    if (project === null) {
      return;
    }
    for (const perspective of project.perspectives) {
      this.projectStore.setRuns(perspective.id, path, [], 'edit');
    }
  }

  private hasAnyRuns(path: string): boolean {
    const project = this.projectStore.getProject();
    if (project === null) {
      return false;
    }
    return project.perspectives.some(
      (perspective) =>
        this.projectStore.getRuns(perspective.id, path).length > 0,
    );
  }

  private onDidSave(document: vscode.TextDocument): void {
    if (!this.projectService.isEligibleDocument(document)) {
      return;
    }
    if (this.saveTimer !== undefined) {
      clearTimeout(this.saveTimer);
    }
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      void this.saveCoordinator.flush();
    }, SAVE_FLUSH_DELAY_MS);
  }

  dispose(): void {
    if (this.saveTimer !== undefined) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
    }
    this.tracker.dispose();
    this.saveListener.dispose();
  }
}
