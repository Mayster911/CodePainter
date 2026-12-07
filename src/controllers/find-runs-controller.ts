import * as vscode from 'vscode';
import type { DocumentRegistry } from '../adapters/vscode/document-registry';
import { trimWhitespaceRange } from '../core/operations';
import {
  createTextSnapshot,
  storedRangeToOffsetRange,
} from '../core/positions';
import {
  NONE_TAG,
  type Perspective,
  type StoredRun,
} from '../core/types';
import {
  buildNoTagResults,
  collapsePreview,
  type FindRunsFile,
} from '../model/find-runs';
import type { ActivePerspectiveService } from '../services/active-perspective-service';
import type { ProjectService, ProjectState } from '../services/project-service';
import type { ProjectStore } from '../services/project-store';
import {
  parseFindRunsMessage,
  type FindRunsResultState,
  type FindRunsState,
  type FindRunsTagState,
} from '../shared/messages';
import type { Logger } from '../shared/logging';
import type { FindRunsPanel } from '../ui/find-runs-panel';
import { revealStoredRange } from '../ui/reveal-run';

const ALL_FILTER = 'all';
const NONE_FILTER = 'none';
const MAX_RESULTS = 2000;
const BATCH_SIZE = 20;

function notReadyMessage(state: ProjectState): string {
  switch (state.kind) {
    case 'no-folder':
      return 'Open a single folder to find runs.';
    case 'multi-root':
      return 'Code Painter supports single-folder workspaces only.';
    case 'no-config':
      return 'Initialize Code Painter to create codepainter.yaml.';
    case 'nested-config':
      return 'Open the subfolder that contains codepainter.yaml.';
    case 'invalid-config':
      return `codepainter.yaml is invalid: ${state.message}${
        state.line !== undefined ? ` (line ${state.line})` : ''
      }`;
    case 'ready':
      return '';
  }
}

function runLabel(run: StoredRun): string {
  return `${run.start.line}:${run.start.column}–${run.end.line}:${run.end.column}`;
}

function runId(path: string, run: StoredRun): string {
  return `${path}:${runLabel(run)}:${run.tagId}`;
}

function previewForRun(
  projectService: ProjectService,
  path: string,
  run: StoredRun,
): string | undefined {
  const document = vscode.workspace.textDocuments.find(
    (candidate) => projectService.relativePath(candidate.uri) === path,
  );
  if (document === undefined) {
    return undefined;
  }
  try {
    const snapshot = createTextSnapshot(document.getText());
    const range = trimWhitespaceRange(
      snapshot,
      storedRangeToOffsetRange(snapshot, run.start, run.end),
    );
    if (range === undefined) {
      return undefined;
    }
    return collapsePreview(snapshot.text.slice(range.start, range.end));
  } catch {
    return undefined;
  }
}

/**
 * Owns the dedicated cross-file Find Runs results panel. Tag searches are
 * computed from stored runs; No Tag searches scan eligible files and return
 * their untagged, non-whitespace-only spans.
 */
export class FindRunsController implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private revision = 0;
  private filter = ALL_FILTER;
  private results: FindRunsResultState[] = [];
  private loading = false;
  private truncated = false;
  private generation = 0;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly panel: FindRunsPanel,
    private readonly projectService: ProjectService,
    private readonly projectStore: ProjectStore,
    private readonly activePerspective: ActivePerspectiveService,
    private readonly registry: DocumentRegistry,
    private readonly logger: Logger,
  ) {
    this.disposables.push(
      panel.onDidReceiveMessage((message) => {
        void this.handleMessage(message);
      }),
      panel.onDidChangeVisibility((visible) => {
        if (visible) {
          this.scheduleRefresh(0);
        }
      }),
      projectService.onDidChange(() => this.scheduleRefresh(200)),
      projectStore.onDidChange(() => this.scheduleRefresh(200)),
      activePerspective.onDidChange(() => {
        this.filter = ALL_FILTER;
        this.scheduleRefresh(0);
      }),
      vscode.workspace.onDidOpenTextDocument(() => this.scheduleRefresh(200)),
      vscode.workspace.onDidCloseTextDocument(() => this.scheduleRefresh(200)),
      vscode.workspace.onDidChangeTextDocument(() => this.scheduleRefresh(500)),
      vscode.workspace.onDidSaveTextDocument(() => this.scheduleRefresh(300)),
    );
  }

  show(): void {
    this.panel.show();
    void this.refresh();
  }

  dispose(): void {
    if (this.refreshTimer !== undefined) {
      clearTimeout(this.refreshTimer);
    }
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }

  private scheduleRefresh(delayMs: number): void {
    if (!this.panel.visible) {
      return;
    }
    if (this.refreshTimer !== undefined) {
      clearTimeout(this.refreshTimer);
    }
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      void this.refresh();
    }, delayMs);
  }

  private async refresh(): Promise<void> {
    const generation = (this.generation += 1);
    const state = this.projectService.getState();
    const perspective =
      state.kind === 'ready'
        ? this.activePerspective.getActivePerspective()
        : undefined;

    if (perspective === undefined) {
      this.results = [];
      this.loading = false;
      this.truncated = false;
      this.postState(false, [], undefined, state);
      return;
    }

    if (
      this.filter !== ALL_FILTER &&
      this.filter !== NONE_FILTER &&
      !perspective.tags.some((tag) => tag.id === this.filter)
    ) {
      this.filter = ALL_FILTER;
    }

    if (this.filter === NONE_FILTER) {
      this.results = [];
      this.loading = true;
      this.truncated = false;
      this.postState(true, this.buildTags(perspective), perspective, state);
      await this.loadNoTagResults(generation, perspective, state);
      return;
    }

    const built = this.buildTagResults(perspective);
    if (generation !== this.generation) {
      return;
    }
    this.results = built.results;
    this.truncated = built.truncated;
    this.loading = false;
    this.postState(true, this.buildTags(perspective), perspective, state);
  }

  private buildTags(
    perspective: Perspective,
  ): FindRunsTagState[] {
    const counts = new Map<string, number>();
    for (const runs of perspective.files.values()) {
      for (const run of runs) {
        counts.set(run.tagId, (counts.get(run.tagId) ?? 0) + 1);
      }
    }

    return perspective.tags
      .filter((tag) => tag.id !== NONE_TAG.id)
      .map((tag) => ({
        id: tag.id,
        meaning: tag.meaning,
        color: tag.color,
        runCount: counts.get(tag.id) ?? 0,
      }));
  }

  private buildTagResults(
    perspective: Perspective,
  ): { results: FindRunsResultState[]; truncated: boolean } {
    const results: FindRunsResultState[] = [];
    const paths = [...perspective.files.keys()].sort((left, right) =>
      left < right ? -1 : left > right ? 1 : 0,
    );

    for (const path of paths) {
      const runs = perspective.files.get(path) ?? [];
      for (const run of runs) {
        if (this.filter !== ALL_FILTER && run.tagId !== this.filter) {
          continue;
        }
        const tag = perspective.tags.find(
          (candidate) => candidate.id === run.tagId,
        );
        if (tag === undefined || tag.id === NONE_TAG.id) {
          continue;
        }

        results.push({
          id: runId(path, run),
          path,
          start: { ...run.start },
          end: { ...run.end },
          label: runLabel(run),
          tagId: tag.id,
          tagMeaning: tag.meaning,
          color: tag.color,
          preview: previewForRun(this.projectService, path, run),
        });

        if (results.length >= MAX_RESULTS) {
          return { results, truncated: true };
        }
      }
    }

    return { results, truncated: false };
  }

  private async loadNoTagResults(
    generation: number,
    perspective: Perspective,
    projectState: ProjectState,
  ): Promise<void> {
    let eligible: vscode.Uri[];
    try {
      eligible = await this.projectService.enumerateEligibleFiles();
    } catch (error) {
      this.logger.error(
        `Could not enumerate files for No Tag search: ${String(error)}`,
      );
      if (generation === this.generation) {
        this.loading = false;
        this.results = [];
        this.truncated = false;
        this.postState(
          true,
          this.buildTags(perspective),
          perspective,
          projectState,
        );
      }
      return;
    }

    const files: FindRunsFile[] = [];
    for (let index = 0; index < eligible.length; index += BATCH_SIZE) {
      if (generation !== this.generation) {
        return;
      }

      const batch = eligible.slice(index, index + BATCH_SIZE);
      for (const uri of batch) {
        if (generation !== this.generation) {
          return;
        }
        const path = this.projectService.relativePath(uri);
        if (path === null) {
          continue;
        }

        let document: vscode.TextDocument;
        try {
          document = await vscode.workspace.openTextDocument(uri);
        } catch (error) {
          this.logger.warn(
            `No Tag search skipped ${path}: ${String(error)}`,
          );
          continue;
        }

        const text = document.getText();
        if (text.length === 0) {
          continue;
        }

        const snapshot = createTextSnapshot(text);
        const valid = this.registry.validateRuns(perspective, path, {
          uri,
          document,
          snapshot,
        });
        files.push({ path, text, runs: valid });
      }

      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    }

    if (generation !== this.generation) {
      return;
    }

    const built = buildNoTagResults(files, MAX_RESULTS);
    this.results = built.results;
    this.truncated = built.truncated;
    this.loading = false;
    this.postState(true, this.buildTags(perspective), perspective, projectState);
  }

  private postState(
    ready: boolean,
    tags: FindRunsTagState[],
    perspective: ReturnType<ActivePerspectiveService['getActivePerspective']>,
    projectState: ProjectState,
  ): void {
    const message = ready
      ? undefined
      : perspective === undefined
        ? projectState.kind === 'ready'
          ? 'Activate a perspective to find runs.'
          : notReadyMessage(projectState)
        : undefined;

    const state: FindRunsState = {
      revision: (this.revision += 1),
      ready,
      message,
      perspectiveName: perspective?.name,
      tags,
      filter: this.filter,
      results: ready ? this.results : [],
      loading: ready ? this.loading : false,
      truncated: ready ? this.truncated : false,
    };
    this.panel.setState(state);
  }

  private async handleMessage(raw: unknown): Promise<void> {
    const parsed = parseFindRunsMessage(raw);
    if (!parsed.ok) {
      this.logger.warn(`Ignoring an invalid find-runs message: ${parsed.error}`);
      return;
    }

    switch (parsed.message.type) {
      case 'ready':
      case 'refresh':
        await this.refresh();
        return;
      case 'setFilter': {
        const perspective = this.activePerspective.getActivePerspective();
        if (perspective === undefined) {
          return;
        }
        const filter = parsed.message.filter;
        if (
          filter === ALL_FILTER ||
          filter === NONE_FILTER ||
          perspective.tags.some((tag) => tag.id === filter)
        ) {
          this.filter = filter;
          await this.refresh();
        }
        return;
      }
      case 'reveal': {
        const id = parsed.message.id;
        const result = this.results.find(
          (candidate) => candidate.id === id,
        );
        if (result !== undefined) {
          await revealStoredRange(
            this.projectService,
            {
              path: result.path,
              start: result.start,
              end: result.end,
            },
            this.logger,
          );
        }
        return;
      }
    }
  }
}
