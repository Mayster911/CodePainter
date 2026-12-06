import * as vscode from 'vscode';
import type { Perspective, Tag } from '../core/types';
import { buildRunGroups, type RunPreview } from '../model/run-groups';
import { tagIconUri } from '../adapters/vscode/tree-icons';
import type { ActivePerspectiveService } from '../services/active-perspective-service';
import type { ProjectService } from '../services/project-service';
import type { ProjectStore } from '../services/project-store';
import { Commands } from '../shared/commands';
import type { Logger } from '../shared/logging';

class TagGroupItem extends vscode.TreeItem {
  constructor(
    readonly tag: Tag,
    readonly runs: RunItem[],
  ) {
    super(tag.meaning, vscode.TreeItemCollapsibleState.Expanded);
    this.id = `tag:${tag.id}`;
    this.description = `${runs.length} run${runs.length === 1 ? '' : 's'}`;
    this.iconPath = tagIconUri(tag);
    this.contextValue = 'codepainter.tagGroup';
  }
}

class RunItem extends vscode.TreeItem {
  constructor(
    readonly preview: RunPreview,
    readonly path: string,
    tag: Tag,
  ) {
    super(preview.label, vscode.TreeItemCollapsibleState.None);
    this.id = `run:${path}:${preview.startOffset}:${preview.stored.tagId}`;
    this.description = preview.preview;
    const tooltip = new vscode.MarkdownString();
    tooltip.appendMarkdown(`**${tag.meaning}**\n\n`);
    tooltip.appendCodeblock(
      `${path} ${preview.label}\n${preview.text}`,
      'text',
    );
    this.tooltip = tooltip;
    this.contextValue = 'codepainter.run';
    this.command = {
      command: Commands.revealRun,
      title: 'Reveal Run',
      arguments: [
        {
          path,
          start: preview.stored.start,
          end: preview.stored.end,
        },
      ],
    };
  }
}

type RunTreeNode = TagGroupItem | RunItem;

interface ActiveFile {
  document: vscode.TextDocument;
  path: string;
  perspective: Perspective;
}

/**
 * Native Runs tree scoped to the active file, grouped by explicit tag in
 * perspective order. No Tag never appears.
 */
export class RunsTree
  implements vscode.TreeDataProvider<RunTreeNode>, vscode.Disposable
{
  public static readonly viewType = 'codepainter.runs';

  private readonly changeEmitter = new vscode.EventEmitter<void>();
  private readonly visibilityEmitter = new vscode.EventEmitter<boolean>();
  private readonly disposables: vscode.Disposable[] = [];
  private view: vscode.TreeView<RunTreeNode> | undefined;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;

  readonly onDidChangeTreeData = this.changeEmitter.event;
  readonly onDidChangeVisibility = this.visibilityEmitter.event;

  constructor(
    private readonly projectService: ProjectService,
    private readonly projectStore: ProjectStore,
    private readonly activePerspective: ActivePerspectiveService,
    private readonly logger: Logger,
  ) {
    this.disposables.push(
      vscode.window.onDidChangeActiveTextEditor(() => this.refresh()),
      vscode.workspace.onDidOpenTextDocument(() => this.refresh()),
      vscode.workspace.onDidCloseTextDocument(() => this.refresh()),
      vscode.workspace.onDidSaveTextDocument(() => this.refresh()),
      vscode.workspace.onDidChangeTextDocument(() => this.scheduleRefresh()),
      this.projectService.onDidChange(() => this.refresh()),
      this.projectStore.onDidChange(() => this.refresh()),
      this.activePerspective.onDidChange(() => this.refresh()),
    );
  }

  get visible(): boolean {
    return this.view?.visible ?? false;
  }

  attachView(view: vscode.TreeView<RunTreeNode>): void {
    this.view = view;
    this.disposables.push(
      view.onDidChangeVisibility(() => {
        this.visibilityEmitter.fire(view.visible);
        this.refresh();
      }),
    );
    this.updateView();
    this.visibilityEmitter.fire(view.visible);
  }

  getTreeItem(element: RunTreeNode): vscode.TreeItem {
    return element;
  }

  getChildren(element?: RunTreeNode): RunTreeNode[] {
    if (element instanceof TagGroupItem) {
      return element.runs;
    }
    if (element instanceof RunItem) {
      return [];
    }
    const file = this.activeFile();
    if (file === undefined) {
      return [];
    }
    const runs = this.projectStore.getRuns(file.perspective.id, file.path);
    const groups = buildRunGroups(
      runs,
      file.perspective.tags,
      file.document.getText(),
    );
    return groups.map(
      (group) =>
        new TagGroupItem(
          group.tag,
          group.runs.map(
            (preview) => new RunItem(preview, file.path, group.tag),
          ),
        ),
    );
  }

  refresh(): void {
    this.updateView();
    this.changeEmitter.fire();
  }

  dispose(): void {
    if (this.refreshTimer !== undefined) {
      clearTimeout(this.refreshTimer);
    }
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.changeEmitter.dispose();
    this.visibilityEmitter.dispose();
  }

  private scheduleRefresh(): void {
    if (this.refreshTimer !== undefined) {
      clearTimeout(this.refreshTimer);
    }
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      this.refresh();
    }, 150);
  }

  private activeFile(): ActiveFile | undefined {
    const perspective = this.activePerspective.getActivePerspective();
    if (perspective === undefined) {
      return undefined;
    }
    const editor = vscode.window.activeTextEditor;
    if (editor === undefined) {
      return undefined;
    }
    if (!this.projectService.isEligibleDocument(editor.document)) {
      return undefined;
    }
    const path = this.projectService.relativePath(editor.document.uri);
    if (path === null) {
      return undefined;
    }
    return { document: editor.document, path, perspective };
  }

  private updateView(): void {
    if (this.view === undefined) {
      return;
    }

    const perspective = this.activePerspective.getActivePerspective();
    if (perspective === undefined) {
      this.view.description = undefined;
      this.view.message =
        this.projectService.getState().kind === 'ready'
          ? 'Activate a perspective to see runs.'
          : 'No project is loaded.';
      return;
    }

    const editor = vscode.window.activeTextEditor;
    if (editor === undefined) {
      this.view.description = undefined;
      this.view.message = 'Open a file to see its runs.';
      return;
    }

    if (!this.projectService.isEligibleDocument(editor.document)) {
      this.view.description = undefined;
      this.view.message =
        'This file is not eligible for painting. Check the allowed extensions.';
      return;
    }

    const path = this.projectService.relativePath(editor.document.uri);
    if (path === null) {
      this.view.description = undefined;
      this.view.message = 'This file is outside the project root.';
      return;
    }

    this.view.description = path;
    const runs = this.projectStore.getRuns(perspective.id, path);
    if (runs.length === 0) {
      this.view.message = 'No painted runs in this file.';
      return;
    }

    const groups = buildRunGroups(
      runs,
      perspective.tags,
      editor.document.getText(),
    );
    if (groups.length === 0) {
      this.view.message = 'No valid painted runs in this file.';
      if (runs.length > 0) {
        this.logger.warn(
          `All ${runs.length} run(s) in ${path} are outside the current document.`,
        );
      }
      return;
    }
    this.view.message = undefined;
  }
}
