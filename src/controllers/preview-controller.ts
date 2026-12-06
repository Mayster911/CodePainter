import * as vscode from 'vscode';
import type { DocumentRegistry } from '../adapters/vscode/document-registry';
import type { DecorationRenderer } from '../adapters/vscode/decoration-renderer';
import { applyToSelections } from '../core/operations';
import {
  createTextSnapshot,
  storedRunsToOffsetRuns,
} from '../core/positions';
import { buildSpans } from '../core/span-builder';
import {
  NONE_TAG,
  pairKey,
  type OffsetRange,
} from '../core/types';
import type { ActivePerspectiveService } from '../services/active-perspective-service';
import type { ActiveTagService } from '../services/active-tag-service';
import type { ProjectService } from '../services/project-service';
import type { ProjectStore } from '../services/project-store';
import type { Logger } from '../shared/logging';
import type { RenderController } from './render-controller';

const NO_TAG_OUTLINE = '#888888';

function opaqueColor(color: string): string {
  return /^#[0-9a-fA-F]{8}$/u.test(color) ? color.slice(0, 7) : color;
}

/**
 * Renders the hypothetical result of applying the active tag to the current
 * selections. The committed decorations are restored whenever the preview is
 * cleared or suspended.
 */
export class PreviewController implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private suspended = false;
  private showing = false;
  private previewEditor: vscode.TextEditor | undefined;

  constructor(
    private readonly projectService: ProjectService,
    private readonly projectStore: ProjectStore,
    private readonly registry: DocumentRegistry,
    private readonly activePerspective: ActivePerspectiveService,
    private readonly activeTag: ActiveTagService,
    private readonly renderer: DecorationRenderer,
    private readonly renderController: RenderController,
    private readonly isPaintMode: () => boolean,
    private readonly logger: Logger,
  ) {
    this.disposables.push(
      vscode.window.onDidChangeTextEditorSelection((event) => {
        if (event.textEditor === vscode.window.activeTextEditor) {
          this.suspended = false;
          this.refresh();
        }
      }),
      vscode.window.onDidChangeActiveTextEditor(() => this.refresh()),
      activeTag.onDidChange(() => this.refresh()),
      activePerspective.onDidChange(() => this.suspend()),
      projectService.onDidChange(() => this.suspend()),
      projectStore.onDidChange(() => {
        if (!this.suspended) {
          this.refresh();
        }
      }),
    );
  }

  /** Recompute the preview for the active editor's current selections. */
  refresh(): void {
    const editor = vscode.window.activeTextEditor;
    if (editor === undefined) {
      this.clear();
      return;
    }

    if (this.previewEditor !== undefined && this.previewEditor !== editor) {
      this.clear();
    }

    const perspective = this.activePerspective.getActivePerspective();
    const tagId = this.activeTag.getActiveTagId();
    if (
      !this.isPaintMode() ||
      this.suspended ||
      perspective === undefined ||
      tagId === undefined ||
      !this.projectService.isEligibleDocument(editor.document)
    ) {
      this.clear();
      return;
    }

    const selections = editor.selections.filter(
      (selection) => !selection.isEmpty,
    );
    if (selections.length === 0) {
      this.clear();
      return;
    }

    const path = this.projectService.relativePath(editor.document.uri);
    if (path === null) {
      this.clear();
      return;
    }

    const snapshot = createTextSnapshot(editor.document.getText());
    const open = {
      uri: editor.document.uri,
      document: editor.document,
      snapshot,
    };
    const valid = this.registry.validateRuns(perspective, path, open);
    const offsetRuns = storedRunsToOffsetRuns(snapshot, valid);
    const ranges: OffsetRange[] = selections.map((selection) => ({
      start: editor.document.offsetAt(selection.start),
      end: editor.document.offsetAt(selection.end),
    }));
    const allowed = new Set(
      perspective.allowedTagOverlaps.map((pair) =>
        pairKey(pair.a, pair.b),
      ),
    );

    let next;
    try {
      next = applyToSelections(
        offsetRuns,
        ranges,
        tagId,
        allowed,
        snapshot,
      );
    } catch (error) {
      this.logger.warn(
        `Could not build the paint preview in ${path}: ${String(error)}`,
      );
      this.clear();
      return;
    }

    const spans = buildSpans(next, perspective.tags, snapshot).spans;
    this.renderer.render(editor, spans, perspective.tags);

    const tag = perspective.tags.find((candidate) => candidate.id === tagId);
    const isNone = tag === undefined || tag.id === NONE_TAG.id;
    const color =
      tag === undefined || isNone ? NO_TAG_OUTLINE : opaqueColor(tag.color);
    this.renderer.setPreviewOutline(
      editor,
      selections.map(
        (selection) => new vscode.Range(selection.start, selection.end),
      ),
      color,
      isNone,
    );

    this.previewEditor = editor;
    this.showing = true;
  }

  /** Suspend the preview until the next selection change. */
  suspend(): void {
    this.suspended = true;
    this.clear();
  }

  /** Remove the outline and restore the committed decorations. */
  clear(): void {
    const editor = this.previewEditor;
    if (editor !== undefined) {
      try {
        this.renderer.clearPreviewOutline(editor);
      } catch {
        // The editor may already be closed.
      }
    }
    this.previewEditor = undefined;

    const wasShowing = this.showing;
    this.showing = false;
    if (wasShowing) {
      this.renderController.renderAll();
    }
  }

  dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.clear();
  }
}
