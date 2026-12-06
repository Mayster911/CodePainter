import * as vscode from 'vscode';
import { storedRangeToOffsetRange } from '../../core/positions';
import {
  NONE_TAG,
  type Perspective,
  type StoredRun,
  type TextSnapshot,
} from '../../core/types';
import { findPathKey } from '../../core/paths';
import type { Logger } from '../../shared/logging';
import { snapshotOfDocument } from './text-snapshot';

export interface OpenDocument {
  uri: vscode.Uri;
  document: vscode.TextDocument;
  snapshot: TextSnapshot;
}

/**
 * Tracks open documents and their last-known text snapshots. Edit tracking
 * reads the previous snapshot before the registry is updated with the new one.
 */
export class DocumentRegistry implements vscode.Disposable {
  private readonly documents = new Map<string, OpenDocument>();
  private readonly warnedRuns = new Set<string>();
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly logger: Logger,
    private readonly caseInsensitivePaths = false,
  ) {
    for (const document of vscode.workspace.textDocuments) {
      this.track(document);
    }

    this.disposables.push(
      vscode.workspace.onDidOpenTextDocument((document) => {
        this.track(document);
      }),
      vscode.workspace.onDidCloseTextDocument((document) => {
        this.closeDocument(document);
      }),
      vscode.workspace.onDidRenameFiles((event) => {
        for (const file of event.files) {
          this.rename(file.oldUri, file.newUri);
        }
      }),
      vscode.workspace.onDidDeleteFiles((event) => {
        for (const uri of event.files) {
          this.documents.delete(uri.toString());
        }
      }),
    );
  }

  getOpen(uri: vscode.Uri): OpenDocument | undefined {
    return this.documents.get(uri.toString());
  }

  getSnapshot(uri: vscode.Uri): TextSnapshot | undefined {
    return this.getOpen(uri)?.snapshot;
  }

  /** Find the snapshot by document identity, which survives a URI rename. */
  getSnapshotForDocument(
    document: vscode.TextDocument,
  ): TextSnapshot | undefined {
    for (const entry of this.documents.values()) {
      if (entry.document === document) {
        return entry.snapshot;
      }
    }
    return undefined;
  }

  track(document: vscode.TextDocument): OpenDocument {
    const key = document.uri.toString();
    const existing = this.documents.get(key);
    if (existing !== undefined && existing.document === document) {
      return existing;
    }

    const entry: OpenDocument = {
      uri: document.uri,
      document,
      snapshot: snapshotOfDocument(document),
    };
    this.documents.set(key, entry);
    return entry;
  }

  /** Replace the snapshot for every entry backed by `document`. */
  setSnapshot(
    document: vscode.TextDocument,
    snapshot: TextSnapshot,
  ): void {
    for (const entry of this.documents.values()) {
      if (entry.document === document) {
        entry.snapshot = snapshot;
        return;
      }
    }

    // A change can arrive before the open notification is processed. Track the
    // document with the supplied snapshot so the next change has a baseline.
    this.documents.set(document.uri.toString(), {
      uri: document.uri,
      document,
      snapshot,
    });
  }

  async open(uri: vscode.Uri): Promise<OpenDocument | null> {
    const existing = this.getOpen(uri);
    if (existing !== undefined) {
      return existing;
    }
    try {
      const document = await vscode.workspace.openTextDocument(uri);
      return this.track(document);
    } catch (error) {
      this.logger.warn(`Could not open ${uri.toString()}: ${String(error)}`);
      return null;
    }
  }

  close(uri: vscode.Uri): void {
    this.documents.delete(uri.toString());
  }

  /**
   * Drop runs whose tag is unknown/reserved or whose stored range is outside
   * the open document. Invalid runs are logged once per path and range.
   */
  validateRuns(
    perspective: Perspective,
    path: string,
    open: OpenDocument,
  ): StoredRun[] {
    const key = findPathKey(
      perspective.files,
      path,
      this.caseInsensitivePaths,
    );
    const runs = key === undefined ? [] : perspective.files.get(key) ?? [];
    const tags = new Set(perspective.tags.map((tag) => tag.id));
    const valid: StoredRun[] = [];

    for (const run of runs) {
      if (run.tagId === NONE_TAG.id || !tags.has(run.tagId)) {
        this.warnOnce(run, path, 'unknown or reserved tag');
        continue;
      }
      try {
        storedRangeToOffsetRange(open.snapshot, run.start, run.end);
        valid.push(run);
      } catch {
        this.warnOnce(run, path, 'out-of-bounds range');
      }
    }

    return valid;
  }

  private warnOnce(run: StoredRun, path: string, reason: string): void {
    const key = [
      path,
      run.tagId,
      `${run.start.line}:${run.start.column}`,
      `${run.end.line}:${run.end.column}`,
    ].join('\u0000');
    if (this.warnedRuns.has(key)) {
      return;
    }
    this.warnedRuns.add(key);
    this.logger.warn(
      `Ignoring a run with an ${reason} in ${path} at ` +
        `${run.start.line}:${run.start.column}-${run.end.line}:${run.end.column}.`,
    );
  }

  private closeDocument(document: vscode.TextDocument): void {
    for (const [key, entry] of [...this.documents]) {
      if (entry.document === document) {
        this.documents.delete(key);
      }
    }
  }

  private rename(oldUri: vscode.Uri, newUri: vscode.Uri): void {
    const key = oldUri.toString();
    const entry = this.documents.get(key);
    if (entry === undefined) {
      return;
    }
    this.documents.delete(key);
    this.documents.set(newUri.toString(), { ...entry, uri: newUri });
  }

  dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.documents.clear();
    this.warnedRuns.clear();
  }
}
