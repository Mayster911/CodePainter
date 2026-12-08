import * as vscode from 'vscode';
import { ConfigConflictError } from '../model/errors';
import type { Logger } from '../shared/logging';
import type { ProjectService } from './project-service';
import type { ProjectStore } from './project-store';
import type { YamlRepository } from './yaml-repository';

/** Serialize and write the project, and save the active eligible document. */
export class SaveCoordinator {
  constructor(
    private readonly projectService: ProjectService,
    private readonly repository: YamlRepository,
    private readonly store: ProjectStore,
    private readonly logger: Logger,
  ) {}

  async save(): Promise<boolean> {
    const projectSaved = await this.saveProject();

    const editor = vscode.window.activeTextEditor;
    if (
      editor !== undefined &&
      this.projectService.isEligibleDocument(editor.document) &&
      editor.document.isDirty
    ) {
      try {
        const saved = await editor.document.save();
        if (!saved) {
          void vscode.window.showErrorMessage(
            'Code Painter: could not save the active file.',
          );
          return false;
        }
      } catch (error) {
        this.logger.error(
          `Could not save the active document: ${String(error)}`,
        );
        void vscode.window.showErrorMessage(
          `Code Painter: could not save the active file: ${String(error)}`,
        );
        return false;
      }
    }

    return projectSaved;
  }

  /** Save only codepainter.yaml, used by bulk apply and flush paths. */
  async saveProject(): Promise<boolean> {
    const state = this.projectService.getState();
    if (state.kind !== 'ready') {
      return false;
    }

    if (!this.store.isDirty()) {
      return true;
    }

    const project = this.store.getProject();
    if (project === null) {
      return false;
    }

    try {
      await this.repository.write(state.root, project);
      this.store.markSaved();
      this.logger.info('Saved codepainter.yaml.');
      return true;
    } catch (error) {
      this.logger.error(`Could not save codepainter.yaml: ${String(error)}`);
      if (error instanceof ConfigConflictError) {
        void vscode.window.showErrorMessage(error.message);
      } else {
        void vscode.window.showErrorMessage(
          `Code Painter: could not save codepainter.yaml: ${String(error)}`,
        );
      }
      return false;
    }
  }

  /** Best-effort flush used by deactivate and document-save hooks. */
  async flush(): Promise<void> {
    await this.saveProject();
  }
}
