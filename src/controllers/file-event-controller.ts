import * as vscode from 'vscode';
import type { Logger } from '../shared/logging';
import type { ProjectService } from '../services/project-service';
import type { ProjectStore } from '../services/project-store';

/**
 * Keeps stored run keys in sync with file renames and deletes. Renames inside
 * the workspace move the key in every perspective; a rename out of the
 * workspace or a delete removes the key. The project is marked dirty so the
 * next save writes the new YAML keys.
 */
export class FileEventController implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[];

  constructor(
    private readonly projectService: ProjectService,
    private readonly projectStore: ProjectStore,
    private readonly logger: Logger,
  ) {
    this.disposables = [
      vscode.workspace.onDidRenameFiles((event) => {
        for (const file of event.files) {
          this.handleRename(file.oldUri, file.newUri);
        }
      }),
      vscode.workspace.onDidDeleteFiles((event) => {
        for (const uri of event.files) {
          this.handleDelete(uri);
        }
      }),
    ];
  }

  /** Move runs for a rename, or remove them when the file leaves the root. */
  handleRename(oldUri: vscode.Uri, newUri: vscode.Uri): void {
    if (this.projectStore.getProject() === null) {
      return;
    }

    const oldPath = this.projectService.relativePath(oldUri);
    if (oldPath === null) {
      return;
    }

    const newPath = this.projectService.relativePath(newUri);
    if (newPath === null) {
      if (this.projectStore.removeRuns(oldPath, 'structural')) {
        this.logger.info(
          `Removed painted runs for ${oldPath}; the file left the workspace.`,
        );
      }
      return;
    }

    if (oldPath === newPath) {
      return;
    }

    if (this.projectStore.moveRuns(oldPath, newPath, 'structural')) {
      this.logger.info(`Moved painted runs from ${oldPath} to ${newPath}.`);
    }
  }

  /** Remove runs for a deleted file. */
  handleDelete(uri: vscode.Uri): void {
    if (this.projectStore.getProject() === null) {
      return;
    }

    const path = this.projectService.relativePath(uri);
    if (path !== null && this.projectStore.removeRuns(path, 'structural')) {
      this.logger.info(`Removed painted runs for deleted file ${path}.`);
    }
  }

  dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }
}
