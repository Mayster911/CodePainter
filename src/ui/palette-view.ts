import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';

/**
 * Phase 0 placeholder for the CodePainter palette.
 * The real state, tag grid, and message protocol arrive in Phase 4.
 */
export class PaletteView implements vscode.WebviewViewProvider {
  public static readonly viewType = 'codepainter.palette';

  constructor(private readonly extensionUri: vscode.Uri) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    const distMedia = vscode.Uri.joinPath(this.extensionUri, 'dist', 'media');
    const distWebview = vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview');

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [distMedia, distWebview],
    };

    const scriptUri = webviewView.webview.asWebviewUri(
      vscode.Uri.joinPath(distWebview, 'palette.js'),
    );
    const styleUri = webviewView.webview.asWebviewUri(
      vscode.Uri.joinPath(distMedia, 'palette.css'),
    );
    const nonce = randomBytes(16).toString('hex');

    webviewView.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webviewView.webview.cspSource}; script-src 'nonce-${nonce}';">
  <link rel="stylesheet" href="${styleUri}">
  <title>CodePainter</title>
</head>
<body>
  <div id="root" class="placeholder">
    <h2>CodePainter</h2>
    <p>The palette will appear here.</p>
  </div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
