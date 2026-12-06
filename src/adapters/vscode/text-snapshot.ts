import * as vscode from 'vscode';
import { createTextSnapshot } from '../../core/positions';
import type { TextSnapshot } from '../../core/types';

/** Build a model snapshot from the current document text. */
export function snapshotOfDocument(
  document: vscode.TextDocument,
): TextSnapshot {
  return createTextSnapshot(document.getText());
}

/** Convert a VS Code position to a UTF-16 offset in `document`. */
export function offsetAt(
  document: vscode.TextDocument,
  position: vscode.Position,
): number {
  return document.offsetAt(position);
}

/** Convert a UTF-16 offset in `document` to a VS Code position. */
export function positionAt(
  document: vscode.TextDocument,
  offset: number,
): vscode.Position {
  return document.positionAt(offset);
}
