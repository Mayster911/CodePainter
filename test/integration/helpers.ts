import * as vscode from 'vscode';

/**
 * Write a file for a test and keep any open editor for it in sync with disk.
 * Integration suites share one extension host, so a document left open by an
 * earlier suite can otherwise keep stale content after the file is rewritten.
 */
export async function writeWorkspaceFile(
  uri: vscode.Uri,
  text: string,
): Promise<void> {
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(text));

  const document = vscode.workspace.textDocuments.find(
    (candidate) => candidate.uri.toString() === uri.toString(),
  );
  if (document === undefined || document.getText() === text) {
    return;
  }

  await vscode.window.showTextDocument(document);
  await vscode.commands.executeCommand('workbench.action.files.revert');
}
