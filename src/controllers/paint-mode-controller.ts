import * as vscode from 'vscode';
import type { EditorLockService } from '../adapters/vscode/editor-lock-service';
import type { ActivePerspectiveService } from '../services/active-perspective-service';
import type { ProjectService } from '../services/project-service';
import { ContextKeys } from '../shared/context-keys';
import type { Logger } from '../shared/logging';
import type { PaletteView } from '../ui/palette-view';
import type { PreviewController } from './preview-controller';

/**
 * Owns the paint-mode state machine. Paint mode is active only while the
 * project is ready, a perspective is active, the palette is visible, and the
 * active editor is an eligible file. Entering locks the focused editor; any
 * lock failure keeps paint mode off (fail closed).
 */
export class PaintModeController implements vscode.Disposable {
  private active = false;
  private lockFailed = false;
  private lastError: string | undefined;
  private transitioning = false;
  private queued = false;
  private readonly changeEmitter = new vscode.EventEmitter<boolean>();
  private readonly disposables: vscode.Disposable[] = [];

  readonly onDidChange = this.changeEmitter.event;

  constructor(
    private readonly projectService: ProjectService,
    private readonly activePerspective: ActivePerspectiveService,
    private readonly paletteView: PaletteView,
    private readonly editorLock: EditorLockService,
    private readonly preview: PreviewController,
    private readonly logger: Logger,
  ) {
    this.disposables.push(
      paletteView.onDidChangeVisibility(() => void this.refresh()),
      vscode.window.onDidChangeActiveTextEditor(() => {
        this.clearLockError();
        void this.refresh();
      }),
      activePerspective.onDidChange(() => {
        this.clearLockError();
        void this.refresh();
      }),
      projectService.onDidChange(() => {
        this.clearLockError();
        void this.refresh();
      }),
      vscode.workspace.onDidCloseTextDocument(() => void this.refresh()),
    );
  }

  isActive(): boolean {
    return this.active;
  }

  /** The most recent lock failure, shown as a palette warning. */
  getLastError(): string | undefined {
    return this.lastError;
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

  /** Clear a previous lock failure and try again. */
  async retry(): Promise<void> {
    this.clearLockError();
    await this.refresh();
  }

  dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.preview.clear();
    this.editorLock.setPaintModeActive(false);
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
      return;
    }

    if (desired && this.active) {
      const editor = vscode.window.activeTextEditor;
      if (editor === undefined) {
        await this.exit();
        return;
      }

      const locked = await this.editorLock.lock(editor);
      if (!locked) {
        this.lockFailed = true;
        this.lastError =
          'Code Painter could not make the editor read-only, so painting is disabled.';
        await this.exit();
        this.showLockError();
      }
    }
  }

  private shouldPaint(): boolean {
    if (this.lockFailed) {
      return false;
    }
    if (this.projectService.getState().kind !== 'ready') {
      return false;
    }
    if (this.activePerspective.getActivePerspective() === undefined) {
      return false;
    }
    if (!this.paletteView.visible) {
      return false;
    }
    const editor = vscode.window.activeTextEditor;
    return (
      editor !== undefined &&
      this.projectService.isEligibleDocument(editor.document)
    );
  }

  private async enter(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (editor === undefined) {
      return;
    }

    const locked = await this.editorLock.lock(editor);
    if (!locked) {
      this.lockFailed = true;
      this.lastError =
        'Code Painter could not make the editor read-only, so painting is disabled.';
      await this.setContext(false);
      this.showLockError();
      this.fire();
      return;
    }

    this.clearLockError();
    this.active = true;
    this.editorLock.setPaintModeActive(true);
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
    this.editorLock.setPaintModeActive(false);
    await this.editorLock.unlockActive();
    await this.setContext(false);
    this.logger.info('Paint mode exited.');
    this.fire();
  }

  private clearLockError(): void {
    this.lockFailed = false;
    this.lastError = undefined;
  }

  private showLockError(): void {
    void vscode.window
      .showErrorMessage(
        'Code Painter: could not make the editor read-only, so painting is disabled.',
        'Retry',
      )
      .then((choice) => {
        if (choice === 'Retry') {
          void this.retry();
        }
      });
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
