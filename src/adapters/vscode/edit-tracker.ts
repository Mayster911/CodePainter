import * as vscode from 'vscode';
import {
  isWholeDocumentReplacement,
  type OffsetContentChange,
} from '../../core/edit-mapping';
import type { TextSnapshot } from '../../core/types';
import { snapshotOfDocument } from './text-snapshot';

export interface EditTrackerEvent {
  document: vscode.TextDocument;
  previous: TextSnapshot;
  next: TextSnapshot;
  changes: OffsetContentChange[];
  wholeFile: boolean;
}

export interface EditTrackerHost {
  /** Whether runs should be updated for this document. */
  isEligible(document: vscode.TextDocument): boolean;
  /** Last snapshot seen for this document. */
  getSnapshot(document: vscode.TextDocument): TextSnapshot | undefined;
  /** Store the new snapshot after every change, eligible or not. */
  setSnapshot(
    document: vscode.TextDocument,
    snapshot: TextSnapshot,
  ): void;
  /** Called for eligible documents after the snapshot was updated. */
  onEdit(event: EditTrackerEvent): void;
}

/**
 * Listens to VS Code document changes and forwards offset-space changes with
 * the previous and next snapshots. Snapshot bookkeeping stays current even for
 * ineligible documents so they can be tracked immediately if the config makes
 * them eligible later.
 */
export class EditTracker implements vscode.Disposable {
  private readonly disposable: vscode.Disposable;

  constructor(private readonly host: EditTrackerHost) {
    this.disposable = vscode.workspace.onDidChangeTextDocument((event) =>
      this.handleChange(event),
    );
  }

  private handleChange(event: vscode.TextDocumentChangeEvent): void {
    if (event.contentChanges.length === 0) {
      return;
    }

    const previous = this.host.getSnapshot(event.document);
    const next = snapshotOfDocument(event.document);
    if (previous === undefined) {
      this.host.setSnapshot(event.document, next);
      return;
    }

    const changes: OffsetContentChange[] = event.contentChanges.map(
      (change) => ({
        start: change.rangeOffset,
        end: change.rangeOffset + change.rangeLength,
        newLength: change.text.length,
      }),
    );

    this.host.setSnapshot(event.document, next);
    if (!this.host.isEligible(event.document)) {
      return;
    }

    this.host.onEdit({
      document: event.document,
      previous,
      next,
      changes,
      wholeFile: isWholeDocumentReplacement(changes, previous.text.length),
    });
  }

  dispose(): void {
    this.disposable.dispose();
  }
}
