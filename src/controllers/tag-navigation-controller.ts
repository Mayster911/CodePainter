import * as vscode from 'vscode';
import { cycleTag, tagByIndex } from '../model/tag-navigation';
import type { ActivePerspectiveService } from '../services/active-perspective-service';
import type { ActiveTagService } from '../services/active-tag-service';
import type { Logger } from '../shared/logging';

/**
 * Keyboard tag switching. Alt+0 selects No Tag and Alt+1..Alt+9 select the
 * remaining tags in palette order; Alt+. / Alt+, cycle through every tag.
 */
export class TagNavigationController {
  constructor(
    private readonly activePerspective: ActivePerspectiveService,
    private readonly activeTag: ActiveTagService,
    private readonly logger: Logger,
  ) {}

  async selectByIndex(index: unknown): Promise<boolean> {
    if (typeof index !== 'number' || !Number.isInteger(index)) {
      return false;
    }
    const perspective = this.activePerspective.getActivePerspective();
    if (perspective === undefined) {
      return false;
    }

    const tag = tagByIndex(perspective.tags, index);
    if (tag === undefined) {
      return false;
    }

    this.activeTag.setActiveTag(tag.id);
    await this.focusEditor();
    this.logger.info(`Selected tag "${tag.meaning}" with Alt+${index}.`);
    return true;
  }

  async next(): Promise<boolean> {
    return this.cycle(1);
  }

  async previous(): Promise<boolean> {
    return this.cycle(-1);
  }

  private async cycle(direction: 1 | -1): Promise<boolean> {
    const perspective = this.activePerspective.getActivePerspective();
    if (perspective === undefined) {
      return false;
    }

    const tag = cycleTag(
      perspective.tags,
      this.activeTag.getActiveTagId(),
      direction,
    );
    if (tag === undefined) {
      return false;
    }

    this.activeTag.setActiveTag(tag.id);
    await this.focusEditor();
    this.logger.info(`Cycled to tag "${tag.meaning}".`);
    return true;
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
