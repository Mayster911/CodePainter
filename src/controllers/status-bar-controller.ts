import * as vscode from 'vscode';
import type { ActivePerspectiveService } from '../services/active-perspective-service';
import type { ActiveTagService } from '../services/active-tag-service';
import type { ProjectService } from '../services/project-service';
import type { ProjectStore } from '../services/project-store';
import { Commands } from '../shared/commands';

/**
 * Status bar readout for the active perspective and tag. Hidden whenever no
 * perspective is active; clicking it opens the palette.
 */
export class StatusBarController implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly projectService: ProjectService,
    projectStore: ProjectStore,
    activePerspective: ActivePerspectiveService,
    activeTag: ActiveTagService,
  ) {
    this.item = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Left,
      100,
    );
    this.item.command = Commands.focusPalette;
    this.item.tooltip = 'Code Painter — click to open the palette.';

    this.disposables.push(
      activePerspective.onDidChange(() => this.update(activePerspective, activeTag)),
      activeTag.onDidChange(() => this.update(activePerspective, activeTag)),
      projectStore.onDidChange(() => this.update(activePerspective, activeTag)),
      projectService.onDidChange(() =>
        this.update(activePerspective, activeTag),
      ),
    );

    this.update(activePerspective, activeTag);
  }

  private update(
    activePerspective: ActivePerspectiveService,
    activeTag: ActiveTagService,
  ): void {
    const perspective =
      this.projectService.getState().kind === 'ready'
        ? activePerspective.getActivePerspective()
        : undefined;
    if (perspective === undefined) {
      this.item.hide();
      return;
    }

    const tag = activeTag.getActiveTag();
    this.item.text =
      tag === undefined
        ? `$(paintcan) ${perspective.name}`
        : `$(paintcan) ${perspective.name} · ${tag.meaning}`;
    this.item.show();
  }

  dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.item.dispose();
  }
}
