import * as vscode from 'vscode';
import {
  createTextSnapshot,
  storedRangeToOffsetRange,
} from '../core/positions';
import { NONE_TAG, type Position, type StoredRun } from '../core/types';
import type { ActivePerspectiveService } from '../services/active-perspective-service';
import type { ProjectService } from '../services/project-service';
import type { Logger } from '../shared/logging';
import { revealStoredRange } from './reveal-run';

interface TagPick extends vscode.QuickPickItem {
  tagId: string | null;
}

interface RunPick extends vscode.QuickPickItem {
  path: string;
  start: Position;
  end: Position;
}

const MAX_PREVIEW_LENGTH = 80;

function collapseWhitespace(value: string): string {
  const collapsed = value.replace(/\s+/gu, ' ').trim();
  return collapsed.length <= MAX_PREVIEW_LENGTH
    ? collapsed
    : `${collapsed.slice(0, MAX_PREVIEW_LENGTH - 1)}…`;
}

function previewFor(
  documents: readonly vscode.TextDocument[],
  projectService: ProjectService,
  path: string,
  run: StoredRun,
): string | undefined {
  const document = documents.find(
    (candidate) => projectService.relativePath(candidate.uri) === path,
  );
  if (document === undefined) {
    return undefined;
  }
  try {
    const snapshot = createTextSnapshot(document.getText());
    const range = storedRangeToOffsetRange(snapshot, run.start, run.end);
    return collapseWhitespace(snapshot.text.slice(range.start, range.end));
  } catch {
    return undefined;
  }
}

/**
 * Two-step cross-file navigator: pick a tag (or All tags), then a run.
 * Works independently of paint mode.
 */
export async function findRuns(
  projectService: ProjectService,
  activePerspective: ActivePerspectiveService,
  logger: Logger,
): Promise<void> {
  const perspective = activePerspective.getActivePerspective();
  if (perspective === undefined) {
    void vscode.window.showWarningMessage(
      'Code Painter: activate a perspective first.',
    );
    return;
  }

  const counts = new Map<string, number>();
  let total = 0;
  for (const runs of perspective.files.values()) {
    for (const run of runs) {
      total += 1;
      counts.set(run.tagId, (counts.get(run.tagId) ?? 0) + 1);
    }
  }

  if (total === 0) {
    void vscode.window.showInformationMessage(
      'Code Painter: this perspective has no painted runs yet.',
    );
    return;
  }

  const tagItems: TagPick[] = [
    { label: 'All tags', description: `${total} run${total === 1 ? '' : 's'}`, tagId: null },
  ];
  for (const tag of perspective.tags) {
    if (tag.id === NONE_TAG.id) {
      continue;
    }
    const count = counts.get(tag.id) ?? 0;
    if (count === 0) {
      continue;
    }
    tagItems.push({
      label: tag.meaning,
      description: `${count} run${count === 1 ? '' : 's'}`,
      tagId: tag.id,
    });
  }

  const pickedTag = await vscode.window.showQuickPick(tagItems, {
    title: 'Find Runs by Tag',
    placeHolder: 'Select a tag, or All tags',
  });
  if (pickedTag === undefined) {
    return;
  }

  const documents = vscode.workspace.textDocuments;
  const runItems: RunPick[] = [];
  const filePaths = [...perspective.files.keys()].sort((left, right) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  for (const path of filePaths) {
    const runs = perspective.files.get(path) ?? [];
    for (const run of runs) {
      if (pickedTag.tagId !== null && run.tagId !== pickedTag.tagId) {
        continue;
      }
      const tag = perspective.tags.find(
        (candidate) => candidate.id === run.tagId,
      );
      if (tag === undefined) {
        continue;
      }
      runItems.push({
        label: `${path}:${run.start.line}:${run.start.column}–${run.end.line}:${run.end.column}`,
        description: tag.meaning,
        detail: previewFor(documents, projectService, path, run),
        path,
        start: run.start,
        end: run.end,
      });
    }
  }

  if (runItems.length === 0) {
    void vscode.window.showInformationMessage(
      'Code Painter: no runs match the selected tag.',
    );
    return;
  }

  const pickedRun = await vscode.window.showQuickPick(runItems, {
    title: 'Find Runs by Tag',
    placeHolder: 'Select a run to open',
    matchOnDescription: true,
    matchOnDetail: true,
  });
  if (pickedRun === undefined) {
    return;
  }

  logger.info(
    `Opening ${pickedRun.path} ${pickedRun.start.line}:${pickedRun.start.column}.`,
  );
  await revealStoredRange(
    projectService,
    {
      path: pickedRun.path,
      start: pickedRun.start,
      end: pickedRun.end,
    },
    logger,
  );
}
