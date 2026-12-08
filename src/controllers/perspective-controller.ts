import * as vscode from 'vscode';
import {
  NONE_TAG,
  pairKey,
  type Perspective,
  type Project,
  type StoredRun,
  type Tag,
  type TagPair,
} from '../core/types';
import { normalizeFileExtension } from '../model/file-extension';
import { generateUuidV4 } from '../model/ids';
import {
  findOverlapFiles,
  keepOnlyTagInOverlaps,
} from '../model/overlap-resolution';
import type { ActivePerspectiveService } from '../services/active-perspective-service';
import { extensionOf } from '../services/path-eligibility';
import type { ProjectService, ProjectState } from '../services/project-service';
import type { ProjectStore } from '../services/project-store';
import type { SaveCoordinator } from '../services/save-coordinator';
import {
  parsePerspectiveMessage,
  type PerspectiveEditorPerspectiveState,
  type PerspectiveEditorState,
  type PerspectiveToHost,
} from '../shared/messages';
import type { Logger } from '../shared/logging';
import type { PerspectiveEditorPanel } from '../ui/perspective-editor-panel';

const MAX_NAME_LENGTH = 80;
const COLOR_PATTERN = /^#[0-9A-Fa-f]{8}$/;

function normalizeName(value: string, label: string): string {
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_NAME_LENGTH) {
    throw new Error(
      `Code Painter: ${label} must be 1..${MAX_NAME_LENGTH} characters.`,
    );
  }
  return trimmed;
}

function normalizeColor(value: string): string {
  const color = value.toUpperCase();
  if (!COLOR_PATTERN.test(color)) {
    throw new Error(
      'Code Painter: expected a color in #RRGGBBAA format.',
    );
  }
  return color;
}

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

function totalRuns(perspective: Perspective): number {
  let count = 0;
  for (const runs of perspective.files.values()) {
    count += runs.length;
  }
  return count;
}

function canonicalPair(a: string, b: string): TagPair {
  return a < b ? { a, b } : { a: b, b: a };
}

function describePaths(paths: readonly string[]): string {
  const shown = paths.slice(0, 5);
  const suffix =
    paths.length > shown.length
      ? ` and ${paths.length - shown.length} more file(s)`
      : '';
  return `${shown.join(', ')}${suffix}`;
}

/**
 * How many distinct tagged files use `extension`, and how many runs they hold.
 * Runs are kept when an extension is removed, so the UI warns before hiding
 * them.
 */
function extensionUsage(
  project: Project,
  extension: string,
): { files: number; runs: number } {
  const files = new Set<string>();
  let runs = 0;
  for (const perspective of project.perspectives) {
    for (const [path, pathRuns] of perspective.files) {
      if (pathRuns.length === 0 || extensionOf(path) !== extension) {
        continue;
      }
      files.add(path);
      runs += pathRuns.length;
    }
  }
  return { files: files.size, runs };
}

function notReadyMessage(state: ProjectState): string {
  switch (state.kind) {
    case 'no-folder':
      return 'Open a single folder to open settings.';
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

/**
 * Owns validated perspective/tag/overlap mutations and the panel state.
 * Every message is validated on the host; invalid edits never touch the store.
 */
export class PerspectiveController implements vscode.Disposable {
  private revision = 0;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly panel: PerspectiveEditorPanel,
    private readonly projectService: ProjectService,
    private readonly projectStore: ProjectStore,
    private readonly activePerspective: ActivePerspectiveService,
    private readonly saveCoordinator: SaveCoordinator,
    private readonly logger: Logger,
  ) {
    this.disposables.push(
      panel.onDidReceiveMessage((message) => {
        void this.handleMessage(message);
      }),
      projectService.onDidChange(() => this.refresh()),
      projectStore.onDidChange(() => this.refresh()),
      activePerspective.onDidChange(() => this.refresh()),
    );
  }

  show(): void {
    this.panel.show();
    this.refresh();
  }

  refresh(): void {
    this.panel.setState(this.buildState());
  }

  dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }

  buildState(): PerspectiveEditorState {
    const state = this.projectService.getState();
    const project = this.projectStore.getProject();
    const ready = state.kind === 'ready' && project !== null;
    const activeId = this.activePerspective.getActivePerspectiveId() ?? null;

    const perspectives: PerspectiveEditorPerspectiveState[] = [];
    if (ready && project !== null) {
      for (const perspective of project.perspectives) {
        perspectives.push({
          id: perspective.id,
          name: perspective.name,
          isActive: perspective.id === activeId,
          tags: perspective.tags.map((tag) => ({
            id: tag.id,
            meaning: tag.meaning,
            color: tag.color,
            isNone: tag.id === NONE_TAG.id,
            runCount: countRuns(perspective, tag.id),
          })),
          overlaps: perspective.allowedTagOverlaps.map((pair) => ({
            a: pair.a,
            b: pair.b,
          })),
        });
      }
    }

    return {
      revision: (this.revision += 1),
      ready,
      message: ready ? undefined : notReadyMessage(state),
      fileExtensions:
        ready && project !== null ? [...project.fileExtensions] : [],
      perspectives,
      activePerspectiveId: activeId,
    };
  }

  private async handleMessage(raw: unknown): Promise<void> {
    const parsed = parsePerspectiveMessage(raw);
    if (!parsed.ok) {
      this.logger.warn(
        `Ignoring an invalid perspective-editor message: ${parsed.error}`,
      );
      this.panel.postError(
        'Code Painter: the edit request was invalid and was ignored.',
      );
      return;
    }

    try {
      const changed = await this.dispatch(parsed.message);
      if (changed) {
        this.refresh();
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Perspective edit rejected: ${message}`);
      this.panel.postError(message);
    }
  }

  private async dispatch(message: PerspectiveToHost): Promise<boolean> {
    switch (message.type) {
      case 'ready':
        this.refresh();
        return false;
      case 'addFileExtension':
        return this.addFileExtension(message.extension);
      case 'removeFileExtension':
        return this.removeFileExtension(message.extension);
      case 'addPerspective':
        this.addPerspective(message.name);
        return true;
      case 'renamePerspective':
        this.renamePerspective(message.perspectiveId, message.name);
        return true;
      case 'deletePerspective':
        await this.deletePerspective(message.perspectiveId);
        return true;
      case 'addTag':
        this.addTag(message.perspectiveId, message.meaning, message.color);
        return true;
      case 'updateTag':
        return this.updateTag(
          message.perspectiveId,
          message.tagId,
          message.meaning,
          message.color,
        );
      case 'deleteTag':
        await this.deleteTag(message.perspectiveId, message.tagId);
        return true;
      case 'moveTag':
        return this.moveTag(
          message.perspectiveId,
          message.tagId,
          message.direction,
        );
      case 'addOverlap':
        return this.addOverlap(
          message.perspectiveId,
          message.a,
          message.b,
        );
      case 'removeOverlap':
        return this.removeOverlap(
          message.perspectiveId,
          message.a,
          message.b,
        );
      case 'save':
        await this.saveCoordinator.save();
        return false;
    }
  }

  private requireProject(): Project {
    if (this.projectService.getState().kind !== 'ready') {
      throw new Error('Code Painter: the project is not ready.');
    }
    const project = this.projectStore.getProject();
    if (project === null) {
      throw new Error('Code Painter: no project is loaded.');
    }
    return project;
  }

  private requirePerspective(id: string): Perspective {
    if (this.projectService.getState().kind !== 'ready') {
      throw new Error('Code Painter: the project is not ready.');
    }
    const perspective = this.projectStore.getPerspective(id);
    if (perspective === undefined) {
      throw new Error('Code Painter: that perspective no longer exists.');
    }
    return perspective;
  }

  private addFileExtension(rawExtension: string): boolean {
    const project = this.requireProject();
    const extension = normalizeFileExtension(rawExtension);
    if (project.fileExtensions.includes(extension)) {
      throw new Error(
        `Code Painter: ".${extension}" is already an allowed extension.`,
      );
    }

    this.projectStore.setFileExtensions([
      ...project.fileExtensions,
      extension,
    ]);
    return true;
  }

  private async removeFileExtension(
    rawExtension: string,
  ): Promise<boolean> {
    const project = this.requireProject();
    const extension = normalizeFileExtension(rawExtension);
    if (!project.fileExtensions.includes(extension)) {
      throw new Error(
        `Code Painter: ".${extension}" is not an allowed extension.`,
      );
    }

    const usage = extensionUsage(project, extension);
    if (usage.files > 0) {
      const choice = await vscode.window.showWarningMessage(
        `Remove the ".${extension}" extension?`,
        {
          modal: true,
          detail: `${usage.files} tagged file(s) contain ${usage.runs} run(s). They stay in codepainter.yaml but become ineligible for painting until ".${extension}" is added back.`,
        },
        'Remove extension',
      );
      if (choice !== 'Remove extension') {
        return false;
      }
    }

    return this.projectStore.setFileExtensions(
      project.fileExtensions.filter(
        (candidate) => candidate !== extension,
      ),
    );
  }

  private addPerspective(rawName: string): void {
    const project = this.requireProject();
    const name = normalizeName(rawName, 'perspective name');
    if (
      project.perspectives.some(
        (perspective) =>
          perspective.name.toLowerCase() === name.toLowerCase(),
      )
    ) {
      throw new Error(
        `Code Painter: a perspective named "${name}" already exists.`,
      );
    }

    const perspective: Perspective = {
      id: generateUuidV4(),
      name,
      tags: [{ ...NONE_TAG }],
      allowedTagOverlaps: [],
      files: new Map(),
    };
    this.projectStore.addPerspective(perspective);
    if (this.activePerspective.getActivePerspective() === undefined) {
      this.activePerspective.setActivePerspective(perspective.id);
    }
  }

  private renamePerspective(id: string, rawName: string): void {
    const project = this.requireProject();
    const perspective = this.requirePerspective(id);
    const name = normalizeName(rawName, 'perspective name');
    if (
      project.perspectives.some(
        (candidate) =>
          candidate.id !== id &&
          candidate.name.toLowerCase() === name.toLowerCase(),
      )
    ) {
      throw new Error(
        `Code Painter: a perspective named "${name}" already exists.`,
      );
    }
    if (name === perspective.name) {
      return;
    }
    this.projectStore.updatePerspective(id, (draft) => {
      draft.name = name;
    });
  }

  private async deletePerspective(id: string): Promise<void> {
    const perspective = this.requirePerspective(id);
    const runs = totalRuns(perspective);
    const choice = await vscode.window.showWarningMessage(
      `Delete perspective "${perspective.name}"? This removes its ${runs} run(s) and cannot be undone.`,
      { modal: true },
      'Delete',
    );
    if (choice !== 'Delete') {
      return;
    }
    this.projectStore.removePerspective(id);
  }

  private addTag(
    perspectiveId: string,
    rawMeaning: string,
    rawColor: string,
  ): void {
    const perspective = this.requirePerspective(perspectiveId);
    const meaning = normalizeName(rawMeaning, 'tag meaning');
    const color = normalizeColor(rawColor);
    this.requireUniqueMeaning(perspective, meaning, undefined);

    const tag: Tag = {
      id: generateUuidV4(),
      meaning,
      color,
    };
    this.projectStore.updatePerspective(perspectiveId, (draft) => {
      draft.tags.push(tag);
    });
  }

  private updateTag(
    perspectiveId: string,
    tagId: string,
    rawMeaning: string,
    rawColor: string,
  ): boolean {
    if (tagId === NONE_TAG.id) {
      throw new Error('Code Painter: the reserved No Tag cannot be edited.');
    }
    const perspective = this.requirePerspective(perspectiveId);
    const tag = perspective.tags.find((candidate) => candidate.id === tagId);
    if (tag === undefined) {
      throw new Error('Code Painter: that tag no longer exists.');
    }

    const meaning = normalizeName(rawMeaning, 'tag meaning');
    const color = normalizeColor(rawColor);
    this.requireUniqueMeaning(perspective, meaning, tagId);
    if (meaning === tag.meaning && color === tag.color) {
      return false;
    }

    this.projectStore.updatePerspective(perspectiveId, (draft) => {
      const target = draft.tags.find((candidate) => candidate.id === tagId);
      if (target !== undefined) {
        target.meaning = meaning;
        target.color = color;
      }
    });
    return true;
  }

  private async deleteTag(
    perspectiveId: string,
    tagId: string,
  ): Promise<void> {
    if (tagId === NONE_TAG.id) {
      throw new Error('Code Painter: the reserved No Tag cannot be deleted.');
    }
    const perspective = this.requirePerspective(perspectiveId);
    const tag = perspective.tags.find((candidate) => candidate.id === tagId);
    if (tag === undefined) {
      throw new Error('Code Painter: that tag no longer exists.');
    }

    const count = countRuns(perspective, tagId);
    const choice = await vscode.window.showWarningMessage(
      `Delete tag "${tag.meaning}"? This removes ${count} run(s) from every file and cannot be undone.`,
      { modal: true },
      'Delete',
    );
    if (choice !== 'Delete') {
      return;
    }

    this.projectStore.updatePerspective(perspectiveId, (draft) => {
      draft.tags = draft.tags.filter((candidate) => candidate.id !== tagId);
      draft.allowedTagOverlaps = draft.allowedTagOverlaps.filter(
        (pair) => pair.a !== tagId && pair.b !== tagId,
      );
      const files = new Map<string, StoredRun[]>();
      for (const [path, runs] of draft.files) {
        const remaining = runs.filter((run) => run.tagId !== tagId);
        if (remaining.length > 0) {
          files.set(path, remaining);
        }
      }
      draft.files = files;
    });
  }

  private requireUniqueMeaning(
    perspective: Perspective,
    meaning: string,
    ignoreTagId: string | undefined,
  ): void {
    const key = meaning.toLowerCase();
    const clash = perspective.tags.find(
      (tag) =>
        tag.id !== ignoreTagId && tag.meaning.toLowerCase() === key,
    );
    if (clash !== undefined) {
      throw new Error(
        `Code Painter: a tag meaning "${meaning}" already exists in this perspective.`,
      );
    }
  }

  private moveTag(
    perspectiveId: string,
    tagId: string,
    direction: 'up' | 'down',
  ): boolean {
    if (tagId === NONE_TAG.id) {
      throw new Error('Code Painter: the reserved No Tag stays first.');
    }
    const perspective = this.requirePerspective(perspectiveId);
    const index = perspective.tags.findIndex(
      (candidate) => candidate.id === tagId,
    );
    if (index <= 0) {
      throw new Error('Code Painter: that tag no longer exists.');
    }
    const target = direction === 'up' ? index - 1 : index + 1;
    const clamped = Math.max(1, Math.min(target, perspective.tags.length - 1));
    if (clamped === index) {
      return false;
    }

    this.projectStore.updatePerspective(perspectiveId, (draft) => {
      const tags = draft.tags;
      const current = tags[index];
      const other = tags[clamped];
      if (current !== undefined && other !== undefined) {
        tags[index] = other;
        tags[clamped] = current;
      }
    });
    return true;
  }

  private addOverlap(
    perspectiveId: string,
    rawA: string,
    rawB: string,
  ): boolean {
    this.requireOverlapTags(perspectiveId, rawA, rawB);
    const perspective = this.requirePerspective(perspectiveId);
    const pair = canonicalPair(rawA, rawB);
    const key = pairKey(pair.a, pair.b);
    if (
      perspective.allowedTagOverlaps.some(
        (candidate) => pairKey(candidate.a, candidate.b) === key,
      )
    ) {
      return false;
    }

    this.projectStore.updatePerspective(perspectiveId, (draft) => {
      draft.allowedTagOverlaps.push(pair);
      draft.allowedTagOverlaps.sort(
        (left, right) =>
          left.a < right.a
            ? -1
            : left.a > right.a
              ? 1
              : left.b < right.b
                ? -1
                : left.b > right.b
                  ? 1
                  : 0,
      );
    });
    return true;
  }

  private async removeOverlap(
    perspectiveId: string,
    rawA: string,
    rawB: string,
  ): Promise<boolean> {
    this.requireOverlapTags(perspectiveId, rawA, rawB);
    const perspective = this.requirePerspective(perspectiveId);
    const pair = canonicalPair(rawA, rawB);
    const key = pairKey(pair.a, pair.b);
    if (
      !perspective.allowedTagOverlaps.some(
        (candidate) => pairKey(candidate.a, candidate.b) === key,
      )
    ) {
      return false;
    }

    const conflicts = findOverlapFiles(perspective.files, pair.a, pair.b);
    if (conflicts.length === 0) {
      this.removePair(perspectiveId, key);
      return true;
    }

    const tagA = perspective.tags.find((tag) => tag.id === pair.a);
    const tagB = perspective.tags.find((tag) => tag.id === pair.b);
    const meaningA = tagA?.meaning ?? pair.a;
    const meaningB = tagB?.meaning ?? pair.b;
    const keepA = `Keep "${meaningA}"`;
    const keepB = `Keep "${meaningB}"`;
    const choice = await vscode.window.showWarningMessage(
      `Runs of "${meaningA}" and "${meaningB}" overlap. Removing this allowance requires keeping only one tag there.`,
      {
        modal: true,
        detail: `Overlaps found in ${describePaths(conflicts)}. Overlapping runs of the other tag will be deleted.`,
      },
      keepA,
      keepB,
    );

    if (choice !== keepA && choice !== keepB) {
      return false;
    }

    const keepTagId = choice === keepA ? pair.a : pair.b;
    const removeTagId = keepTagId === pair.a ? pair.b : pair.a;
    this.projectStore.updatePerspective(perspectiveId, (draft) => {
      draft.allowedTagOverlaps = draft.allowedTagOverlaps.filter(
        (candidate) => pairKey(candidate.a, candidate.b) !== key,
      );
      draft.files = keepOnlyTagInOverlaps(
        draft.files,
        keepTagId,
        removeTagId,
      );
    });
    return true;
  }

  private removePair(perspectiveId: string, key: string): void {
    this.projectStore.updatePerspective(perspectiveId, (draft) => {
      draft.allowedTagOverlaps = draft.allowedTagOverlaps.filter(
        (candidate) => pairKey(candidate.a, candidate.b) !== key,
      );
    });
  }

  private requireOverlapTags(
    perspectiveId: string,
    a: string,
    b: string,
  ): void {
    if (a === NONE_TAG.id || b === NONE_TAG.id) {
      throw new Error(
        'Code Painter: No Tag cannot be part of an allowed overlap.',
      );
    }
    if (a === b) {
      throw new Error(
        'Code Painter: choose two different tags for an overlap.',
      );
    }
    const perspective = this.requirePerspective(perspectiveId);
    for (const id of [a, b]) {
      if (!perspective.tags.some((tag) => tag.id === id)) {
        throw new Error('Code Painter: one of the selected tags no longer exists.');
      }
    }
  }
}
