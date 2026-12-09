import * as vscode from 'vscode';
import { NONE_TAG, type Perspective, type Project } from '../core/types';
import type { ActivePerspectiveService } from '../services/active-perspective-service';
import type { ActiveTagService } from '../services/active-tag-service';
import type { ProjectService } from '../services/project-service';
import type { ProjectStore } from '../services/project-store';
import type { SaveCoordinator } from '../services/save-coordinator';
import { Commands } from '../shared/commands';
import type {
  PaletteFileState,
  PaletteState,
  PaletteTagState,
} from '../shared/messages';
import { parsePaletteMessage } from '../shared/messages';
import type { Logger } from '../shared/logging';
import type { PaletteView } from '../ui/palette-view';
import type { BulkTagController } from './bulk-tag-controller';
import type { PaintController } from './paint-controller';
import type { PaintModeController } from './paint-mode-controller';
import type { ProjectTrimController } from './project-trim-controller';
import type { UndoController } from './undo-controller';

function countRuns(perspective: Perspective, tagId: string): number {
  let count = 0;
  for (const runs of perspective.files.values()) {
    for (const run of runs) {
      if (run.tagId === tagId) {
        count += 1;
      }
    }
  }
  return count;
}

/**
 * Builds the complete palette state from the current host state and handles
 * validated messages from the palette webview.
 */
export class PaletteController implements vscode.Disposable {
  private revision = 0;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly view: PaletteView,
    private readonly projectService: ProjectService,
    private readonly projectStore: ProjectStore,
    private readonly activePerspective: ActivePerspectiveService,
    private readonly activeTag: ActiveTagService,
    private readonly paintMode: PaintModeController,
    private readonly paintController: PaintController,
    private readonly undoController: UndoController,
    private readonly saveCoordinator: SaveCoordinator,
    private readonly bulkTagController: BulkTagController,
    private readonly trimController: ProjectTrimController,
    private readonly resolveApplyTagShortcut: () => string | undefined,
    private readonly logger: Logger,
  ) {
    this.disposables.push(
      view.onDidReceiveMessage((message) => {
        void this.handleMessage(message);
      }),
      projectService.onDidChange(() => this.refresh()),
      projectStore.onDidChange(() => this.refresh()),
      activePerspective.onDidChange(() => this.refresh()),
      activeTag.onDidChange(() => this.refresh()),
      paintMode.onDidChange(() => this.refresh()),
      undoController.onDidChange(() => this.refresh()),
      bulkTagController.onDidChange(() => this.refresh()),
      vscode.window.onDidChangeActiveTextEditor(() => this.refresh()),
      vscode.workspace.onDidOpenTextDocument(() => this.refresh()),
      vscode.workspace.onDidCloseTextDocument(() => this.refresh()),
    );
    this.refresh();
  }

  /** Build the state snapshot sent to the webview. */
  buildState(): PaletteState {
    const state = this.projectService.getState();
    const project: Project | undefined =
      state.kind === 'ready' ? state.project : undefined;
    const perspective =
      state.kind === 'ready'
        ? this.activePerspective.getActivePerspective()
        : undefined;
    const editor = vscode.window.activeTextEditor;

    let activeFile: PaletteFileState | null = null;
    if (editor !== undefined) {
      const relative = this.projectService.relativePath(editor.document.uri);
      activeFile = {
        path:
          relative ??
          vscode.workspace.asRelativePath(editor.document.uri, false),
        eligible: this.projectService.isEligibleDocument(editor.document),
      };
    }

    const nestedUris =
      state.kind === 'ready' || state.kind === 'no-config'
        ? state.nestedConfigs
        : state.kind === 'nested-config'
          ? state.nested
          : [];

    const tags: PaletteTagState[] =
      perspective?.tags.map((tag) => ({
        id: tag.id,
        meaning: tag.meaning,
        color: tag.color,
        isNone: tag.id === NONE_TAG.id,
        runCount:
          tag.id === NONE_TAG.id ? null : countRuns(perspective, tag.id),
      })) ?? [];

    const activeTagId =
      perspective === undefined
        ? null
        : this.activeTag.getActiveTagId() ?? null;

    return {
      revision: (this.revision += 1),
      projectState: state.kind,
      errorMessage:
        state.kind === 'invalid-config'
          ? `${state.message}${state.line !== undefined ? ` (line ${state.line})` : ''}`
          : undefined,
      nestedConfigs: nestedUris.map((uri) =>
        vscode.workspace.asRelativePath(uri, false),
      ),
      perspectives:
        project?.perspectives.map((candidate) => ({
          id: candidate.id,
          name: candidate.name,
        })) ?? [],
      activePerspectiveId: perspective?.id ?? null,
      tags,
      activeTagId,
      activeFile,
      allowedExtensions: project?.fileExtensions ?? [],
      paintMode: this.paintMode.isActive(),
      applyTagShortcut: this.resolveApplyTagShortcut(),
      hasUnsavedData: this.projectStore.isDirty(),
      canUndoPaint: this.undoController.canUndoCurrent(),
      canRedoPaint: this.undoController.canRedoCurrent(),
      canUndoBulkTag: this.bulkTagController.canUndoBulk(),
    };
  }

  /** Rebuild and post the palette state. */
  refresh(): void {
    this.view.setState(this.buildState());
  }

  dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }

  private async handleMessage(raw: unknown): Promise<void> {
    const parsed = parsePaletteMessage(raw);
    if (!parsed.ok) {
      this.logger.warn(`Ignoring an invalid palette message: ${parsed.error}`);
      return;
    }

    try {
      switch (parsed.message.type) {
        case 'ready':
          break;
        case 'selectPerspective':
          this.activePerspective.setActivePerspective(
            parsed.message.perspectiveId ?? undefined,
          );
          break;
        case 'selectTag':
          this.activeTag.setActiveTag(parsed.message.tagId);
          await this.focusEditor();
          break;
        case 'save':
          await this.saveCoordinator.save();
          break;
        case 'undo':
          await this.paintController.undoPaint();
          break;
        case 'redo':
          await this.paintController.redoPaint();
          break;
        case 'trim':
          await this.trimController.trim();
          break;
        case 'managePerspectives':
          await vscode.commands.executeCommand(
            Commands.openPerspectiveEditor,
          );
          break;
        case 'initialize':
          await this.projectService.initializeProject();
          break;
        case 'openConfig':
          await this.projectService.openConfig();
          break;
        case 'openSubfolder':
          await this.projectService.openSubfolder(parsed.message.path);
          break;
      }
    } catch (error) {
      this.logger.error(
        `Palette action "${parsed.message.type}" failed: ${String(error)}`,
      );
      this.view.postError(`Code Painter: ${String(error)}`);
    }

    this.refresh();
  }

  private async focusEditor(): Promise<void> {
    try {
      await vscode.commands.executeCommand(
        'workbench.action.focusActiveEditorGroup',
      );
    } catch (error) {
      this.logger.warn(
        `Could not return focus to the editor: ${String(error)}`,
      );
    }
  }
}
