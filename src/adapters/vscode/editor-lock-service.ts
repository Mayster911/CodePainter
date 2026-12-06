import * as vscode from 'vscode';
import type { Logger } from '../../shared/logging';

const SET_READONLY = 'workbench.action.files.setActiveEditorReadonlyInSession';
const RESET_READONLY = 'workbench.action.files.resetActiveEditorReadonlyInSession';

/**
 * Tracks session read-only locks issued for paint mode. VS Code's built-in
 * commands act on the focused editor, so only the active editor can be locked
 * or reset at any moment. Editors that were locked earlier stay read-only
 * until they are focused again while paint mode is off.
 */
export class EditorLockService implements vscode.Disposable {
  private readonly lockedUris = new Set<string>();
  private readonly pendingUnlock = new Set<string>();
  private paintModeActive = false;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly logger: Logger) {
    this.disposables.push(
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (editor === undefined || this.paintModeActive) {
          return;
        }
        const key = editor.document.uri.toString();
        if (!this.pendingUnlock.has(key)) {
          return;
        }
        this.pendingUnlock.delete(key);
        this.logger.info(`Restoring write access for ${key}.`);
        void this.resetActiveEditor();
      }),
    );
  }

  /** Tell the service whether paint mode currently owns the active editor. */
  setPaintModeActive(active: boolean): void {
    this.paintModeActive = active;
  }

  /**
   * Lock the focused editor. Returns false when the built-in command is
   * unavailable or fails; callers must fail closed.
   */
  async lock(editor: vscode.TextEditor): Promise<boolean> {
    const key = editor.document.uri.toString();
    if (this.lockedUris.has(key)) {
      return true;
    }

    try {
      await vscode.commands.executeCommand(SET_READONLY);
      this.lockedUris.add(key);
      this.pendingUnlock.delete(key);
      return true;
    } catch (error) {
      this.logger.error(
        `Could not make ${key} read-only for painting: ${String(error)}`,
      );
      return false;
    }
  }

  /**
   * Reset the focused editor when it is locked. Every other locked editor is
   * remembered so it is reset as soon as it gets focus while paint mode is off.
   */
  async unlockActive(): Promise<void> {
    const active = vscode.window.activeTextEditor;
    const activeKey = active?.document.uri.toString();

    for (const key of [...this.lockedUris]) {
      if (key !== activeKey) {
        this.pendingUnlock.add(key);
      }
    }

    if (activeKey !== undefined && this.lockedUris.has(activeKey)) {
      this.lockedUris.delete(activeKey);
      this.pendingUnlock.delete(activeKey);
      await this.resetActiveEditor();
    }
  }

  /** Restore write access to the active editor without touching other locks. */
  async restoreActive(): Promise<void> {
    const active = vscode.window.activeTextEditor;
    if (active === undefined) {
      return;
    }
    const key = active.document.uri.toString();
    this.lockedUris.delete(key);
    this.pendingUnlock.delete(key);
    await this.resetActiveEditor();
  }

  /**
   * Best-effort cleanup used on deactivation. Only the focused editor can be
   * reset; a window reload clears the remaining session locks anyway.
   */
  async resetAllBestEffort(): Promise<void> {
    this.lockedUris.clear();
    this.pendingUnlock.clear();
    if (vscode.window.activeTextEditor === undefined) {
      return;
    }
    await this.resetActiveEditor();
  }

  dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.lockedUris.clear();
    this.pendingUnlock.clear();
  }

  private async resetActiveEditor(): Promise<void> {
    try {
      await vscode.commands.executeCommand(RESET_READONLY);
    } catch (error) {
      this.logger.warn(
        `Could not restore write access for the active editor: ${String(error)}`,
      );
    }
  }
}
