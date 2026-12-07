import * as vscode from 'vscode';
import type { DocumentRegistry } from '../adapters/vscode/document-registry';
import { applyToSelections, offsetRunsEqual } from '../core/operations';
import {
  createTextSnapshot,
  offsetRunsToStoredRuns,
  storedRunsToOffsetRuns,
} from '../core/positions';
import {
  pairKey,
  type OffsetRange,
  type OffsetRun,
  type Perspective,
  type StoredRun,
  type TextSnapshot,
} from '../core/types';
import type { ActivePerspectiveService } from '../services/active-perspective-service';
import type { ActiveTagService } from '../services/active-tag-service';
import type { ProjectService } from '../services/project-service';
import type { ProjectStore } from '../services/project-store';
import type { Logger } from '../shared/logging';
import type { PreviewController } from './preview-controller';
import type { UndoController } from './undo-controller';

interface PaintTarget {
  editor: vscode.TextEditor;
  perspective: Perspective;
  path: string;
  snapshot: TextSnapshot;
  previous: StoredRun[];
  current: OffsetRun[];
}

function allowedPairs(perspective: Perspective): Set<string> {
  return new Set(
    perspective.allowedTagOverlaps.map((pair) => pairKey(pair.a, pair.b)),
  );
}

/**
 * Applies the active tag to every non-empty selection. Leading/trailing
 * whitespace is ignored and whitespace-only selections are no-ops. Committed
 * operations push the previous runs onto the per-file undo stack. Applying
 * requires paint mode so a tag is never written while the editor is still
 * writable.
 */
export class PaintController {
  constructor(
    private readonly projectService: ProjectService,
    private readonly projectStore: ProjectStore,
    private readonly registry: DocumentRegistry,
    private readonly activePerspective: ActivePerspectiveService,
    private readonly activeTag: ActiveTagService,
    private readonly undoController: UndoController,
    private readonly previewController: PreviewController,
    private readonly logger: Logger,
    private readonly isPaintMode: () => boolean,
    private readonly isBulkRunning: () => boolean,
  ) {}

  async applyTag(): Promise<boolean> {
    if (this.isBulkRunning()) {
      void vscode.window.showInformationMessage(
        'Code Painter: bulk tagging is running.',
      );
      return false;
    }
    if (!this.isPaintMode()) {
      return false;
    }

    const target = this.resolveTarget(true);
    if (target === undefined) {
      return false;
    }

    const tagId = this.activeTag.getActiveTagId();
    if (tagId === undefined) {
      void vscode.window.showWarningMessage(
        'Code Painter: select a tag first.',
      );
      return false;
    }

    const ranges = this.selectionRanges(target.editor);
    if (ranges.length === 0) {
      void vscode.window.showInformationMessage(
        'Code Painter: select some text first.',
      );
      return false;
    }

    let next: OffsetRun[];
    try {
      next = applyToSelections(
        target.current,
        ranges,
        tagId,
        allowedPairs(target.perspective),
        target.snapshot,
      );
    } catch (error) {
      this.logger.error(
        `Could not apply the active tag in ${target.path}: ${String(error)}`,
      );
      void vscode.window.showErrorMessage(
        `Code Painter: could not apply the tag. ${String(error)}`,
      );
      return false;
    }

    if (offsetRunsEqual(next, target.current)) {
      return false;
    }

    const nextStored = offsetRunsToStoredRuns(target.snapshot, next);
    let changed = false;
    try {
      changed = this.projectStore.setRuns(
        target.perspective.id,
        target.path,
        nextStored,
        'paint',
      );
    } catch (error) {
      this.logger.error(
        `Could not store painted runs in ${target.path}: ${String(error)}`,
      );
      void vscode.window.showErrorMessage(
        `Code Painter: could not store the painted runs. ${String(error)}`,
      );
      return false;
    }

    if (!changed) {
      return false;
    }

    this.undoController.record(
      target.perspective.id,
      target.path,
      target.previous,
    );
    this.previewController.refresh();
    this.logger.info(
      `Applied "${tagId}" to ${ranges.length} selection(s) in ${target.path}.`,
    );
    return true;
  }

  async undoPaint(): Promise<boolean> {
    if (this.isBulkRunning()) {
      void vscode.window.showInformationMessage(
        'Code Painter: bulk tagging is running.',
      );
      return false;
    }
    const target = this.resolveTarget(false);
    if (target === undefined) {
      return false;
    }

    const previous = this.undoController.undo(
      target.perspective.id,
      target.path,
      target.previous,
    );
    if (previous === undefined) {
      return false;
    }

    let changed = false;
    try {
      changed = this.projectStore.setRuns(
        target.perspective.id,
        target.path,
        previous,
        'undo',
      );
    } catch (error) {
      this.logger.error(
        `Could not undo paint in ${target.path}: ${String(error)}`,
      );
      void vscode.window.showErrorMessage(
        `Code Painter: could not undo the last paint. ${String(error)}`,
      );
      return false;
    }

    if (changed) {
      this.previewController.suspend();
    }
    return changed;
  }

  async redoPaint(): Promise<boolean> {
    if (this.isBulkRunning()) {
      void vscode.window.showInformationMessage(
        'Code Painter: bulk tagging is running.',
      );
      return false;
    }
    const target = this.resolveTarget(false);
    if (target === undefined) {
      return false;
    }

    const next = this.undoController.redo(
      target.perspective.id,
      target.path,
      target.previous,
    );
    if (next === undefined) {
      return false;
    }

    let changed = false;
    try {
      changed = this.projectStore.setRuns(
        target.perspective.id,
        target.path,
        next,
        'redo',
      );
    } catch (error) {
      this.logger.error(
        `Could not redo paint in ${target.path}: ${String(error)}`,
      );
      void vscode.window.showErrorMessage(
        `Code Painter: could not redo the last paint. ${String(error)}`,
      );
      return false;
    }

    if (changed) {
      this.previewController.suspend();
    }
    return changed;
  }

  private selectionRanges(editor: vscode.TextEditor): OffsetRange[] {
    const ranges: OffsetRange[] = [];
    for (const selection of editor.selections) {
      if (selection.isEmpty) {
        continue;
      }
      ranges.push({
        start: editor.document.offsetAt(selection.start),
        end: editor.document.offsetAt(selection.end),
      });
    }
    return ranges;
  }

  private resolveTarget(warn: boolean): PaintTarget | undefined {
    const editor = vscode.window.activeTextEditor;
    if (editor === undefined) {
      if (warn) {
        void vscode.window.showWarningMessage(
          'Code Painter: open an eligible file first.',
        );
      }
      return undefined;
    }

    if (!this.projectService.isEligibleDocument(editor.document)) {
      if (warn) {
        void vscode.window.showWarningMessage(
          'Code Painter: the active file is not eligible for painting.',
        );
      }
      return undefined;
    }

    const perspective = this.activePerspective.getActivePerspective();
    if (perspective === undefined) {
      if (warn) {
        void vscode.window.showWarningMessage(
          'Code Painter: activate a perspective first.',
        );
      }
      return undefined;
    }

    const path = this.projectService.relativePath(editor.document.uri);
    if (path === null) {
      return undefined;
    }

    const snapshot = createTextSnapshot(editor.document.getText());
    const open = {
      uri: editor.document.uri,
      document: editor.document,
      snapshot,
    };
    const previous = this.registry.validateRuns(perspective, path, open);
    const current = storedRunsToOffsetRuns(snapshot, previous);

    return {
      editor,
      perspective,
      path,
      snapshot,
      previous,
      current,
    };
  }
}
