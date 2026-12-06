import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type { HostToPalette, PaletteState } from '../shared/messages';

/**
 * The Palette webview view. The host owns all state; this class only hosts the
 * webview, posts complete state snapshots, and forwards validated messages.
 */
export class PaletteView
  implements vscode.WebviewViewProvider, vscode.Disposable
{
  public static readonly viewType = 'codepainter.palette';

  private view: vscode.WebviewView | undefined;
  private state: PaletteState | undefined;
  private readonly messageEmitter = new vscode.EventEmitter<unknown>();
  private readonly visibilityEmitter = new vscode.EventEmitter<boolean>();

  readonly onDidReceiveMessage = this.messageEmitter.event;
  readonly onDidChangeVisibility = this.visibilityEmitter.event;

  constructor(private readonly extensionUri: vscode.Uri) {}

  get visible(): boolean {
    return this.view?.visible ?? false;
  }

  setState(state: PaletteState): void {
    this.state = state;
    this.postState();
  }

  postError(message: string): void {
    if (this.view === undefined) {
      return;
    }
    const payload: HostToPalette = { type: 'error', message };
    void this.view.webview.postMessage(payload);
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;

    const distMedia = vscode.Uri.joinPath(
      this.extensionUri,
      'dist',
      'media',
    );
    const distWebview = vscode.Uri.joinPath(
      this.extensionUri,
      'dist',
      'webview',
    );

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
  <title>Code Painter</title>
</head>
<body>
  <div id="error-banner" class="error-banner" hidden></div>
  <div id="app" class="palette-root"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;

    webviewView.webview.onDidReceiveMessage((message: unknown) => {
      this.messageEmitter.fire(message);
    });

    webviewView.onDidChangeVisibility(() => {
      this.visibilityEmitter.fire(webviewView.visible);
    });

    webviewView.onDidDispose(() => {
      if (this.view === webviewView) {
        this.view = undefined;
      }
      this.visibilityEmitter.fire(false);
    });

    this.visibilityEmitter.fire(webviewView.visible);
    this.postState();
  }

  dispose(): void {
    this.messageEmitter.dispose();
    this.visibilityEmitter.dispose();
  }

  private postState(): void {
    if (this.view === undefined || this.state === undefined) {
      return;
    }
    const payload: HostToPalette = { type: 'state', state: this.state };
    void this.view.webview.postMessage(payload);
  }
}
