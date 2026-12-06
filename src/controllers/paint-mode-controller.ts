import * as vscode from 'vscode';
import type { ActivePerspectiveService } from '../services/active-perspective-service';
import type { ProjectService } from '../services/project-service';
import { ContextKeys } from '../shared/context-keys';
import type { Logger } from '../shared/logging';
import type { PaletteView } from '../ui/palette-view';
import type { RunsTree } from '../ui/runs-tree';
import type { PreviewController } from './preview-controller';

/**
 * Owns the paint-mode state machine. Paint mode is active only while the
 * project is ready, a perspective is active, the Code Painter activity
 * container is visible, and the active editor is an eligible file.
 */
export class PaintModeController implements vscode.Disposable {
  private active = false;
  private transitioning = false;
  private queued = false;
  private readonly changeEmitter = new vscode.EventEmitter<boolean>();
  private readonly disposables: vscode.Disposable[] = [];

  readonly onDidChange = this.changeEmitter.event;

  constructor(
    private readonly projectService: ProjectService,
    private readonly activePerspective: ActivePerspectiveService,
    private readonly paletteView: PaletteView,
    private readonly runsTree: RunsTree,
    private readonly preview: PreviewController,
    private readonly logger: Logger,
  ) {
    this.disposables.push(
      paletteView.onDidChangeVisibility(() => void this.refresh()),
      runsTree.onDidChangeVisibility(() => void this.refresh()),
      vscode.window.onDidChangeActiveTextEditor(() => void this.refresh()),
      activePerspective.onDidChange(() => void this.refresh()),
      projectService.onDidChange(() => void this.refresh()),
      vscode.workspace.onDidCloseTextDocument(() => void this.refresh()),
    );
  }

  isActive(): boolean {
    return this.active;
  }

  /** Re-evaluate the state machine after any relevant change. */
  async refresh(): Promise<void> {
    if (this.transitioning) {
      this.queued = true;
      return;
    }

    this.transitioning = true;
    try {
      do {
        this.queued = false;
        await this.evaluate();
      } while (this.queued);
    } finally {
      this.transitioning = false;
    }
  }

  dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.preview.clear();
    void this.setContext(false);
    this.changeEmitter.dispose();
  }

  private async evaluate(): Promise<void> {
    const desired = this.shouldPaint();

    if (desired && !this.active) {
      await this.enter();
      return;
    }

    if (!desired && this.active) {
      await this.exit();
    }
  }

  private shouldPaint(): boolean {
    if (this.projectService.getState().kind !== 'ready') {
      return false;
    }
    if (this.activePerspective.getActivePerspective() === undefined) {
      return false;
    }
    if (!this.paletteView.visible && !this.runsTree.visible) {
      return false;
    }
    const editor = vscode.window.activeTextEditor;
    return (
      editor !== undefined &&
      this.projectService.isEligibleDocument(editor.document)
    );
  }

  private async enter(): Promise<void> {
    if (vscode.window.activeTextEditor === undefined) {
      return;
    }

    this.active = true;
    await this.setContext(true);
    this.preview.refresh();
    this.logger.info('Paint mode entered.');
    this.fire();
  }

  private async exit(): Promise<void> {
    if (!this.active) {
      return;
    }

    this.active = false;
    this.preview.clear();
    await this.setContext(false);
    this.logger.info('Paint mode exited.');
    this.fire();
  }

  private async setContext(value: boolean): Promise<void> {
    try {
      await vscode.commands.executeCommand(
        'setContext',
        ContextKeys.paintMode,
        value,
      );
    } catch {
      // The host may be shutting down.
    }
  }

  private fire(): void {
    this.changeEmitter.fire(this.active);
  }
}
