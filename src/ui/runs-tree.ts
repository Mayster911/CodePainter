import * as vscode from 'vscode';

/**
 * Phase 0 placeholder for the Runs tree.
 * The real per-file, per-tag tree arrives in Phase 5.
 */
export class RunsTree implements vscode.TreeDataProvider<vscode.TreeItem>, vscode.Disposable {
  public static readonly viewType = 'codepainter.runs';

  private readonly changeEmitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changeEmitter.event;

  getTreeItem(element: vscode.TreeItem): vscode.TreeItem {
    return element;
  }

  getChildren(): vscode.TreeItem[] {
    return [];
  }

  refresh(): void {
    this.changeEmitter.fire();
  }

  dispose(): void {
    this.changeEmitter.dispose();
  }
}
