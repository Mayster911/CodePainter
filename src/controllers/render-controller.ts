import * as vscode from 'vscode';
import type { DocumentRegistry } from '../adapters/vscode/document-registry';
import type { DecorationRenderer } from '../adapters/vscode/decoration-renderer';
import {
  createTextSnapshot,
  storedRunsToOffsetRuns,
} from '../core/positions';
import { buildSpans } from '../core/span-builder';
import type { OffsetRange, TagId } from '../core/types';
import type { ActivePerspectiveService } from '../services/active-perspective-service';
import type { ProjectService } from '../services/project-service';
import type { ProjectStore } from '../services/project-store';
import { MAX_RENDERED_RUNS_WARNING } from '../shared/constants';
import type { Logger } from '../shared/logging';

/**
 * Renders committed runs for the active perspective on every visible eligible
 * editor. Re-renders on document, project, store, and perspective changes.
 */
export class RenderController implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly projectService: ProjectService,
    private readonly projectStore: ProjectStore,
    private readonly registry: DocumentRegistry,
    private readonly activePerspective: ActivePerspectiveService,
    private readonly renderer: DecorationRenderer,
    private readonly logger: Logger,
  ) {
    this.disposables.push(
      vscode.window.onDidChangeVisibleTextEditors(() => this.renderAll()),
      vscode.window.onDidChangeActiveTextEditor(() => this.renderAll()),
      vscode.workspace.onDidOpenTextDocument(() => this.renderAll()),
      vscode.workspace.onDidCloseTextDocument(() => this.renderAll()),
      projectService.onDidChange(() => this.renderAll()),
      projectStore.onDidChange(() => this.renderAll()),
      activePerspective.onDidChange(() => this.renderAll()),
    );
  }

  renderAll(): void {
    const perspective = this.activePerspective.getActivePerspective();
    if (
      this.projectService.getState().kind !== 'ready' ||
      perspective === undefined
    ) {
      this.renderer.reset();
      return;
    }

    for (const editor of vscode.window.visibleTextEditors) {
      if (!this.projectService.isEligibleDocument(editor.document)) {
        this.renderer.clear(editor);
        continue;
      }
      this.renderer.render(
        editor,
        this.computeSpans(editor.document),
        perspective.tags,
      );
    }
  }

  /**
   * Compute the per-tag offset ranges for a document without touching the
   * editor. Exposed for integration tests and future preview reuse.
   */
  computeSpans(
    document: vscode.TextDocument,
  ): ReadonlyMap<TagId, OffsetRange[]> {
    const perspective = this.activePerspective.getActivePerspective();
    if (
      this.projectService.getState().kind !== 'ready' ||
      perspective === undefined ||
      !this.projectService.isEligibleDocument(document)
    ) {
      return new Map();
    }

    const path = this.projectService.relativePath(document.uri);
    if (path === null) {
      return new Map();
    }

    const snapshot = createTextSnapshot(document.getText());
    const open = { uri: document.uri, document, snapshot };
    const valid = this.registry.validateRuns(perspective, path, open);
    if (valid.length > MAX_RENDERED_RUNS_WARNING) {
      this.logger.warn(
        `Rendering ${valid.length} runs in ${path}; this may be slow.`,
      );
    }

    const offsetRuns = storedRunsToOffsetRuns(snapshot, valid);
    const result = buildSpans(offsetRuns, perspective.tags, snapshot);
    if (result.skipped.length > 0) {
      this.logger.warn(
        `Skipped ${result.skipped.length} invalid run(s) in ${path}.`,
      );
    }
    return result.spans;
  }

  dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.renderer.dispose();
  }
}
