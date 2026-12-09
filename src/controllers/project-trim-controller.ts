import * as vscode from 'vscode';
import { findPathKey } from '../core/paths';
import type { Project } from '../core/types';
import { isCaseInsensitivePlatform } from '../services/path-eligibility';
import type { ProjectService } from '../services/project-service';
import type { ProjectStore } from '../services/project-store';
import type { SaveCoordinator } from '../services/save-coordinator';
import type { Logger } from '../shared/logging';

function describePaths(paths: readonly string[]): string {
  const shown = paths.slice(0, 5);
  const suffix =
    paths.length > shown.length
      ? ` and ${paths.length - shown.length} more`
      : '';
  return `${shown.join(', ')}${suffix}`;
}

function countRunsForPaths(
  project: Project,
  paths: readonly string[],
): number {
  const caseInsensitive = isCaseInsensitivePlatform();
  let runs = 0;
  for (const perspective of project.perspectives) {
    for (const path of paths) {
      const key = findPathKey(
        perspective.files,
        path,
        caseInsensitive,
      );
      if (key !== undefined) {
        runs += perspective.files.get(key)?.length ?? 0;
      }
    }
  }
  return runs;
}

/**
 * Explicit maintenance for codepainter.yaml. Deletions are tracked live while
 * the extension runs; trimming catches files that disappeared earlier, were
 * deleted outside VS Code, or were removed while Code Painter was inactive.
 */
export class ProjectTrimController {
  constructor(
    private readonly projectService: ProjectService,
    private readonly projectStore: ProjectStore,
    private readonly saveCoordinator: SaveCoordinator,
    private readonly logger: Logger,
  ) {}

  /** Stored file paths that no longer exist on disk. */
  async findMissingFiles(): Promise<string[]> {
    const state = this.projectService.getState();
    const project = this.projectStore.getProject();
    if (state.kind !== 'ready' || project === null) {
      return [];
    }

    const paths = new Set<string>();
    for (const perspective of project.perspectives) {
      for (const path of perspective.files.keys()) {
        paths.add(path);
      }
    }

    const missing: string[] = [];
    for (const path of paths) {
      if (!(await this.fileExists(state.root, path))) {
        missing.push(path);
      }
    }
    return missing.sort();
  }

  /** Ask for confirmation, then drop stored entries for missing files. */
  async trim(): Promise<void> {
    const state = this.projectService.getState();
    if (state.kind !== 'ready') {
      void vscode.window.showInformationMessage(
        'Code Painter: no project is loaded.',
      );
      return;
    }
    const project = this.projectStore.getProject();
    if (project === null) {
      return;
    }

    const missing = await this.findMissingFiles();
    if (missing.length === 0) {
      void vscode.window.showInformationMessage(
        'Code Painter: codepainter.yaml is already trim; every stored file exists.',
      );
      return;
    }

    const runs = countRunsForPaths(project, missing);
    const choice = await vscode.window.showWarningMessage(
      'Trim codepainter.yaml?',
      {
        modal: true,
        detail: `${missing.length} stored file(s) with ${runs} run(s) no longer exist: ${describePaths(missing)}. They will be removed from every perspective and codepainter.yaml will be saved.`,
      },
      'Trim',
    );
    if (choice !== 'Trim') {
      return;
    }

    const removed = this.projectStore.pruneFiles(new Set(missing));
    const saved = await this.saveCoordinator.saveProject();
    this.logger.info(
      `Trimmed ${missing.length} missing file(s) and ${removed} run(s).`,
    );
    if (saved) {
      void vscode.window.showInformationMessage(
        `Code Painter: trimmed ${removed} run(s) from ${missing.length} missing file(s).`,
      );
    }
  }

  private async fileExists(root: vscode.Uri, path: string): Promise<boolean> {
    const uri = vscode.Uri.joinPath(root, ...path.split('/'));
    try {
      await vscode.workspace.fs.stat(uri);
      return true;
    } catch (error) {
      if (
        error instanceof vscode.FileSystemError &&
        error.code === 'FileNotFound'
      ) {
        return false;
      }
      this.logger.warn(
        `Could not check whether ${path} exists: ${String(error)}`,
      );
      return true;
    }
  }
}
