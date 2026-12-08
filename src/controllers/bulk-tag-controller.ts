import * as vscode from 'vscode';
import type { DocumentRegistry } from '../adapters/vscode/document-registry';
import { computeUntaggedSpans } from '../core/complement';
import { mergeSameTagRuns } from '../core/operations';
import { findPathKey } from '../core/paths';
import {
  createTextSnapshot,
  offsetRunsToStoredRuns,
  storedRunsToOffsetRuns,
} from '../core/positions';
import {
  NONE_TAG,
  type OffsetRun,
  type Perspective,
  type StoredRun,
  type TagId,
} from '../core/types';
import type { ActivePerspectiveService } from '../services/active-perspective-service';
import { isCaseInsensitivePlatform } from '../services/path-eligibility';
import type { ProjectService } from '../services/project-service';
import type { ProjectChange, ProjectStore } from '../services/project-store';
import type { SaveCoordinator } from '../services/save-coordinator';
import { ContextKeys } from '../shared/context-keys';
import type { Logger } from '../shared/logging';
import type { PreviewController } from './preview-controller';

const BATCH_SIZE = 20;

type BulkOutcome =
  | 'applied'
  | 'cancelled'
  | 'aborted'
  | 'no-text'
  | 'failed';

interface BulkSnapshot {
  perspectiveId: string;
  files: Map<string, StoredRun[]>;
}

interface TagPick extends vscode.QuickPickItem {
  tag: Perspective['tags'][number];
}

function cloneFiles(
  files: ReadonlyMap<string, readonly StoredRun[]>,
): Map<string, StoredRun[]> {
  return new Map(
    [...files].map(([path, runs]) => [
      path,
      runs.map((run) => ({
        tagId: run.tagId,
        start: { ...run.start },
        end: { ...run.end },
      })),
    ]),
  );
}

function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/**
 * The explicit "Tag untagged text" operation. It fills every untagged span in
 * every eligible file for the active perspective, then saves the YAML and keeps
 * one-shot undo state until another mutation or perspective switch.
 */
export class BulkTagController implements vscode.Disposable {
  private readonly changeEmitter = new vscode.EventEmitter<void>();
  private readonly disposables: vscode.Disposable[] = [];
  private snapshot: BulkSnapshot | undefined;
  private running = false;
  private applying = false;

  readonly onDidChange = this.changeEmitter.event;

  constructor(
    private readonly projectService: ProjectService,
    private readonly registry: DocumentRegistry,
    private readonly projectStore: ProjectStore,
    private readonly activePerspective: ActivePerspectiveService,
    private readonly saveCoordinator: SaveCoordinator,
    private readonly previewController: PreviewController,
    private readonly logger: Logger,
  ) {
    this.disposables.push(
      projectStore.onDidChange((change) => this.handleStoreChange(change)),
      activePerspective.onDidChange(() => this.clearSnapshot()),
    );
  }

  isRunning(): boolean {
    return this.running;
  }

  canUndoBulk(): boolean {
    return this.snapshot !== undefined;
  }

  /** UI flow: pick a tag, confirm, save dirty files, and run with progress. */
  async run(): Promise<boolean> {
    if (this.running) {
      void vscode.window.showInformationMessage(
        'Code Painter: bulk tagging is running.',
      );
      return false;
    }

    if (this.projectService.getState().kind !== 'ready') {
      void vscode.window.showWarningMessage(
        'Code Painter: the project is not ready.',
      );
      return false;
    }

    const perspective = this.activePerspective.getActivePerspective();
    if (perspective === undefined) {
      void vscode.window.showWarningMessage(
        'Code Painter: activate a perspective first.',
      );
      return false;
    }

    const tags = perspective.tags.filter((tag) => tag.id !== NONE_TAG.id);
    if (tags.length === 0) {
      void vscode.window.showInformationMessage(
        'Code Painter: this perspective has no tags to apply.',
      );
      return false;
    }

    this.running = true;
    try {
      const picked = await vscode.window.showQuickPick<TagPick>(
        tags.map((tag) => ({
          label: tag.meaning,
          tag,
        })),
        {
          title: 'Tag Untagged Text',
          placeHolder: 'Select the tag to apply to untagged spans',
        },
      );
      if (picked === undefined) {
        return false;
      }

      let eligible: vscode.Uri[];
      try {
        eligible = await this.projectService.enumerateEligibleFiles();
      } catch (error) {
        this.logger.error(
          `Could not enumerate eligible files: ${String(error)}`,
        );
        void vscode.window.showErrorMessage(
          `Code Painter: could not enumerate files: ${String(error)}`,
        );
        return false;
      }

      if (eligible.length === 0) {
        void vscode.window.showInformationMessage(
          'Code Painter: no eligible files were found.',
        );
        return false;
      }

      const proceed = await vscode.window.showWarningMessage(
        `This will scan ${plural(eligible.length, 'eligible file', 'eligible files')} and add explicit "${picked.tag.meaning}" runs for every untagged span in this perspective. This can be slow and can substantially increase the size of codepainter.yaml.`,
        { modal: true },
        'Continue',
      );
      if (proceed !== 'Continue') {
        return false;
      }

      const dirty = vscode.workspace.textDocuments.filter(
        (document) =>
          this.projectService.isEligibleDocument(document) &&
          document.isDirty,
      );
      if (dirty.length > 0) {
        const saveChoice = await vscode.window.showWarningMessage(
          'Some eligible files have unsaved changes. Save them before tagging untagged text?',
          { modal: true },
          'Save and Continue',
        );
        if (saveChoice !== 'Save and Continue') {
          return false;
        }
        for (const document of dirty) {
          const saved = await document.save();
          if (!saved) {
            void vscode.window.showErrorMessage(
              `Code Painter: could not save "${document.uri.fsPath}".`,
            );
            return false;
          }
        }
      }

      const outcome = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: 'Code Painter: Tagging untagged text',
          cancellable: true,
        },
        (progress, token) =>
          this.execute(
            perspective.id,
            picked.tag.id,
            token,
            progress,
            eligible,
          ),
      );
      return outcome === 'applied';
    } finally {
      this.running = false;
    }
  }

  /**
   * Scan and apply without the Quick Pick or confirmation prompts. Exposed for
   * integration tests and command-level reuse.
   */
  async applyBulkTag(
    perspectiveId: string,
    tagId: TagId,
    token?: vscode.CancellationToken,
    progress?: vscode.Progress<{ message?: string; increment?: number }>,
  ): Promise<boolean> {
    if (this.running) {
      void vscode.window.showInformationMessage(
        'Code Painter: bulk tagging is running.',
      );
      return false;
    }

    this.running = true;
    try {
      const outcome = await this.execute(
        perspectiveId,
        tagId,
        token,
        progress,
      );
      return outcome === 'applied';
    } finally {
      this.running = false;
    }
  }

  async undoBulkTag(): Promise<boolean> {
    if (this.running) {
      void vscode.window.showInformationMessage(
        'Code Painter: bulk tagging is running.',
      );
      return false;
    }

    const snapshot = this.snapshot;
    if (snapshot === undefined) {
      return false;
    }

    const perspective = this.projectStore.getPerspective(snapshot.perspectiveId);
    if (perspective === undefined) {
      this.clearSnapshot();
      return false;
    }

    this.applying = true;
    try {
      this.projectStore.updatePerspective(
        snapshot.perspectiveId,
        (draft) => {
          draft.files = cloneFiles(snapshot.files);
        },
        'bulk',
      );
    } catch (error) {
      this.logger.error(`Could not undo bulk tagging: ${String(error)}`);
      void vscode.window.showErrorMessage(
        `Code Painter: could not undo bulk tagging: ${String(error)}`,
      );
      return false;
    } finally {
      this.applying = false;
    }

    this.clearSnapshot();
    this.previewController.suspend();
    void vscode.window.showInformationMessage(
      'Code Painter: bulk tagging undone.',
    );
    return true;
  }

  dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.snapshot = undefined;
    void vscode.commands.executeCommand(
      'setContext',
      ContextKeys.canUndoBulkTag,
      false,
    );
    this.changeEmitter.dispose();
  }

  private async execute(
    perspectiveId: string,
    tagId: TagId,
    token: vscode.CancellationToken | undefined,
    progress: vscode.Progress<{
      message?: string;
      increment?: number;
    }> | undefined,
    eligibleFiles?: vscode.Uri[],
  ): Promise<BulkOutcome> {
    const perspective = this.projectStore.getPerspective(perspectiveId);
    if (this.projectService.getState().kind !== 'ready') {
      void vscode.window.showWarningMessage(
        'Code Painter: the project is not ready.',
      );
      return 'aborted';
    }
    if (
      perspective === undefined ||
      !perspective.tags.some((tag) => tag.id === tagId) ||
      tagId === NONE_TAG.id
    ) {
      void vscode.window.showWarningMessage(
        'Code Painter: the perspective or tag changed. Please retry.',
      );
      return 'aborted';
    }

    if (token?.isCancellationRequested) {
      return this.cancelledOutcome();
    }

    let eligible: vscode.Uri[];
    if (eligibleFiles !== undefined) {
      eligible = eligibleFiles;
    } else {
      try {
        eligible = await this.projectService.enumerateEligibleFiles(token);
      } catch (error) {
        this.logger.error(
          `Could not enumerate eligible files: ${String(error)}`,
        );
        void vscode.window.showErrorMessage(
          `Code Painter: could not enumerate files: ${String(error)}`,
        );
        return 'failed';
      }
    }

    if (eligible.length === 0) {
      void vscode.window.showInformationMessage(
        'Code Painter: no eligible files were found.',
      );
      return 'no-text';
    }

    const revision = this.projectStore.getRevision();
    const caseInsensitive = isCaseInsensitivePlatform();
    const newFiles = cloneFiles(perspective.files);
    const versions = new Map<string, number>();
    let processed = 0;
    let changedFiles = 0;
    let addedSpans = 0;
    let invalidRuns = 0;
    let skippedFiles = 0;

    for (let index = 0; index < eligible.length; index += BATCH_SIZE) {
      if (token?.isCancellationRequested) {
        return this.cancelledOutcome();
      }

      const batch = eligible.slice(index, index + BATCH_SIZE);
      for (const uri of batch) {
        if (token?.isCancellationRequested) {
          return this.cancelledOutcome();
        }
        processed += 1;

        const path = this.projectService.relativePath(uri);
        if (path === null) {
          continue;
        }

        let document: vscode.TextDocument;
        try {
          document = await vscode.workspace.openTextDocument(uri);
        } catch (error) {
          skippedFiles += 1;
          this.logger.warn(
            `Bulk tagging skipped ${path}: ${String(error)}`,
          );
          continue;
        }

        versions.set(document.uri.toString(), document.version);
        const text = document.getText();
        if (text.length === 0) {
          continue;
        }

        const snapshot = createTextSnapshot(text);
        const open = { uri, document, snapshot };
        const rawRuns = this.projectStore.getRuns(perspectiveId, path);
        const valid = this.registry.validateRuns(perspective, path, open);
        invalidRuns += Math.max(0, rawRuns.length - valid.length);

        const offsetRuns = mergeSameTagRuns(
          storedRunsToOffsetRuns(snapshot, valid),
          snapshot,
        );
        const untagged = computeUntaggedSpans(offsetRuns, snapshot);
        if (untagged.spans.length === 0) {
          continue;
        }

        const addedRuns: OffsetRun[] = untagged.spans.map((span) => ({
          tagId,
          start: span.start,
          end: span.end,
        }));
        const merged = offsetRunsToStoredRuns(
          snapshot,
          mergeSameTagRuns([...offsetRuns, ...addedRuns], snapshot),
        );

        const key = findPathKey(newFiles, path, caseInsensitive);
        if (key !== undefined && key !== path) {
          newFiles.delete(key);
        }
        newFiles.set(path, merged);
        changedFiles += 1;
        addedSpans += untagged.spans.length;
      }

      progress?.report({
        message: `${processed}/${eligible.length} files`,
        increment: (batch.length / eligible.length) * 100,
      });

      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    }

    if (token?.isCancellationRequested) {
      return this.cancelledOutcome();
    }

    if (this.projectStore.getRevision() !== revision) {
      void vscode.window.showWarningMessage(
        'Code Painter: the project changed during the scan. Please retry.',
      );
      return 'aborted';
    }

    const current = this.projectStore.getPerspective(perspectiveId);
    if (
      current === undefined ||
      !current.tags.some((tag) => tag.id === tagId)
    ) {
      void vscode.window.showWarningMessage(
        'Code Painter: the perspective or tag changed. Please retry.',
      );
      return 'aborted';
    }

    for (const [uriString, version] of versions) {
      const document = vscode.workspace.textDocuments.find(
        (candidate) => candidate.uri.toString() === uriString,
      );
      if (document !== undefined && document.version !== version) {
        void vscode.window.showWarningMessage(
          'Code Painter: a file changed during the scan. Please retry.',
        );
        return 'aborted';
      }
    }

    if (changedFiles === 0) {
      void vscode.window.showInformationMessage(
        'Code Painter: no untagged text was found.',
      );
      return 'no-text';
    }

    const oldFiles = cloneFiles(perspective.files);
    this.previewController.suspend();
    this.applying = true;
    try {
      this.projectStore.updatePerspective(
        perspectiveId,
        (draft) => {
          draft.files = newFiles;
        },
        'bulk',
      );
    } catch (error) {
      this.logger.error(`Could not apply bulk tagging: ${String(error)}`);
      void vscode.window.showErrorMessage(
        `Code Painter: could not apply bulk tagging: ${String(error)}`,
      );
      return 'failed';
    } finally {
      this.applying = false;
    }

    this.setSnapshot({ perspectiveId, files: oldFiles });

    if (invalidRuns > 0) {
      this.logger.warn(
        `Bulk tagging ignored ${invalidRuns} invalid run(s).`,
      );
    }
    if (skippedFiles > 0) {
      this.logger.warn(
        `Bulk tagging skipped ${skippedFiles} unreadable file(s).`,
      );
    }

    const saved = await this.saveCoordinator.saveProject();
    this.running = false;
    this.logger.info(
      `Bulk tagged ${changedFiles} file(s) with ${addedSpans} span(s); saved=${saved}.`,
    );
    const notes: string[] = [];
    if (invalidRuns > 0) {
      notes.push(`${invalidRuns} invalid run(s) ignored`);
    }
    if (skippedFiles > 0) {
      notes.push(`${skippedFiles} unreadable file(s) skipped`);
    }
    const suffix = notes.length > 0 ? `; ${notes.join('; ')}` : '';
    const summary = `tagged untagged text in ${plural(changedFiles, 'file', 'files')} (${plural(addedSpans, 'span', 'spans')})${suffix}`;
    void vscode.window
      .showInformationMessage(
        saved
          ? `Code Painter: ${summary}.`
          : `Code Painter: ${summary}, but could not save codepainter.yaml.`,
        'Undo',
      )
      .then((choice) => {
        if (choice === 'Undo') {
          void this.undoBulkTag();
        }
      });

    return 'applied';
  }

  private cancelledOutcome(): BulkOutcome {
    void vscode.window.showInformationMessage(
      'Code Painter: bulk tagging cancelled.',
    );
    return 'cancelled';
  }

  private handleStoreChange(change: ProjectChange): void {
    if (this.applying) {
      return;
    }
    if (change.source === 'save') {
      return;
    }
    this.clearSnapshot();
  }

  private setSnapshot(snapshot: BulkSnapshot): void {
    this.snapshot = snapshot;
    this.updateContext();
    this.changeEmitter.fire();
  }

  private clearSnapshot(): void {
    if (this.snapshot === undefined) {
      return;
    }
    this.snapshot = undefined;
    this.updateContext();
    this.changeEmitter.fire();
  }

  private updateContext(): void {
    void vscode.commands
      .executeCommand(
        'setContext',
        ContextKeys.canUndoBulkTag,
        this.snapshot !== undefined,
      )
      .then(undefined, () => {
        // The host may be shutting down.
      });
  }
}
