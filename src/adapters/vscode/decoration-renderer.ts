import * as vscode from 'vscode';
import {
  NONE_TAG,
  type OffsetRange,
  type Tag,
  type TagId,
} from '../../core/types';

interface DecorationEntry {
  color: string;
  type: vscode.TextEditorDecorationType;
}

/**
 * Lazily creates one decoration type per tag and applies per-tag ranges.
 * Types are disposed when a tag disappears from the active perspective.
 */
export class DecorationRenderer implements vscode.Disposable {
  private readonly entries = new Map<TagId, DecorationEntry>();

  render(
    editor: vscode.TextEditor,
    spans: ReadonlyMap<TagId, readonly OffsetRange[]>,
    tags: readonly Tag[],
  ): void {
    const activeTags = new Set<TagId>();

    for (const tag of tags) {
      if (tag.id === NONE_TAG.id) {
        continue;
      }
      activeTags.add(tag.id);
      const type = this.typeFor(tag);
      const ranges = (spans.get(tag.id) ?? []).map(
        (range) =>
          new vscode.Range(
            editor.document.positionAt(range.start),
            editor.document.positionAt(range.end),
          ),
      );
      editor.setDecorations(type, ranges);
    }

    for (const [tagId, entry] of [...this.entries]) {
      if (!activeTags.has(tagId)) {
        // Disposing removes the decoration from every editor.
        entry.type.dispose();
        this.entries.delete(tagId);
      }
    }
  }

  /** Clear every cached decoration type from one editor. */
  clear(editor: vscode.TextEditor): void {
    for (const entry of this.entries.values()) {
      editor.setDecorations(entry.type, []);
    }
  }

  /** Dispose all types, removing their decorations from every editor. */
  reset(): void {
    for (const entry of this.entries.values()) {
      entry.type.dispose();
    }
    this.entries.clear();
  }

  private typeFor(tag: Tag): vscode.TextEditorDecorationType {
    const existing = this.entries.get(tag.id);
    if (existing !== undefined && existing.color === tag.color) {
      return existing.type;
    }

    existing?.type.dispose();
    const type = vscode.window.createTextEditorDecorationType({
      backgroundColor: tag.color,
    });
    this.entries.set(tag.id, { color: tag.color, type });
    return type;
  }

  dispose(): void {
    this.reset();
  }
}
