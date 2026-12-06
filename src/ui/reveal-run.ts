import * as vscode from 'vscode';
import type { Position } from '../core/types';
import { normalizeRelativePath } from '../model/normalize';
import type { ProjectService } from '../services/project-service';
import type { Logger } from '../shared/logging';

export interface RevealRunArgument {
  path: string;
  start: Position;
  end: Position;
}

function isPosition(value: unknown): value is Position {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as { line?: unknown; column?: unknown };
  return (
    typeof candidate.line === 'number' &&
    Number.isInteger(candidate.line) &&
    typeof candidate.column === 'number' &&
    Number.isInteger(candidate.column)
  );
}

function withinDocument(
  document: vscode.TextDocument,
  position: Position,
  inclusiveEnd: boolean,
): boolean {
  if (position.line < 1 || position.line > document.lineCount) {
    return false;
  }
  const line = document.lineAt(position.line - 1);
  const maxColumn = inclusiveEnd ? Math.max(1, line.text.length) : line.text.length + 1;
  return position.column >= 1 && position.column <= maxColumn;
}

/**
 * Open a project file and select a stored (1-based, inclusive) range. Missing
 * files and out-of-bounds ranges clamp to the document and show a warning.
 */
export async function revealStoredRange(
  projectService: ProjectService,
  argument: unknown,
  logger: Logger,
): Promise<void> {
  if (typeof argument !== 'object' || argument === null) {
    void vscode.window.showWarningMessage(
      'Code Painter: could not resolve the run to open.',
    );
    return;
  }

  const candidate = argument as Partial<RevealRunArgument>;
  if (
    typeof candidate.path !== 'string' ||
    candidate.path.length === 0 ||
    !isPosition(candidate.start) ||
    !isPosition(candidate.end)
  ) {
    void vscode.window.showWarningMessage(
      'Code Painter: could not resolve the run to open.',
    );
    return;
  }

  const state = projectService.getState();
  if (!('root' in state)) {
    void vscode.window.showWarningMessage(
      'Code Painter: no project folder is available.',
    );
    return;
  }

  let relativePath: string;
  try {
    relativePath = normalizeRelativePath(candidate.path);
  } catch {
    void vscode.window.showWarningMessage(
      'Code Painter: the run path is outside the project root.',
    );
    return;
  }

  const uri = vscode.Uri.joinPath(state.root, relativePath);
  let document: vscode.TextDocument;
  try {
    document = await vscode.workspace.openTextDocument(uri);
  } catch (error) {
    logger.warn(`Could not open ${relativePath}: ${String(error)}`);
    void vscode.window.showWarningMessage(
      `Code Painter: could not open "${relativePath}".`,
    );
    return;
  }

  const { start, end } = candidate;
  const validStart = withinDocument(document, start, false);
  const validEnd = withinDocument(document, end, true);
  const validRange =
    (start.line < end.line ||
      (start.line === end.line && start.column <= end.column)) &&
    validStart &&
    validEnd;

  if (!validRange) {
    logger.warn(
      `Run range ${start.line}:${start.column}-${end.line}:${end.column} is outside ${relativePath}; clamping.`,
    );
  }

  const startOffset = document.offsetAt(
    new vscode.Position(Math.max(0, start.line - 1), Math.max(0, start.column - 1)),
  );
  const endOffset = document.offsetAt(
    new vscode.Position(Math.max(0, end.line - 1), Math.max(0, end.column)),
  );
  const startPosition = document.positionAt(
    Math.min(startOffset, document.getText().length),
  );
  const endPosition = document.positionAt(
    Math.min(Math.max(startOffset, endOffset), document.getText().length),
  );

  const editor = await vscode.window.showTextDocument(document, {
    preview: false,
  });
  const range = new vscode.Range(startPosition, endPosition);
  editor.selection = new vscode.Selection(startPosition, endPosition);
  editor.revealRange(range, vscode.TextEditorRevealType.InCenter);

  if (!validRange) {
    void vscode.window.showWarningMessage(
      `Code Painter: the run in "${relativePath}" is outside the file; showing the closest position.`,
    );
  }
}
