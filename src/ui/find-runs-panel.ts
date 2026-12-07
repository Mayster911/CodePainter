import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type {
  FindRunsState,
  HostToFindRuns,
} from '../shared/messages';

/**
 * Dedicated cross-file run search results panel. The controller owns the
 * results; the webview renders complete snapshots and forwards filter/reveal
 * actions.
 */
export class FindRunsPanel implements vscode.Disposable {
  public static readonly viewType = 'codepainter.findRuns';

  private panel: vscode.WebviewPanel | undefined;
  private state: FindRunsState | undefined;
  private readonly messageEmitter = new vscode.EventEmitter<unknown>();
  private readonly visibilityEmitter = new vscode.EventEmitter<boolean>();

  readonly onDidReceiveMessage = this.messageEmitter.event;
  readonly onDidChangeVisibility = this.visibilityEmitter.event;

  constructor(private readonly extensionUri: vscode.Uri) {}

  get visible(): boolean {
    return this.panel?.visible ?? false;
  }

  show(): void {
    if (this.panel !== undefined) {
      this.panel.reveal(undefined, false);
      this.postState();
      return;
    }

    this.panel = vscode.window.createWebviewPanel(
      FindRunsPanel.viewType,
      'Code Painter: Find Runs',
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(this.extensionUri, 'dist', 'media'),
          vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview'),
        ],
      },
    );

    this.panel.webview.html = this.html(this.panel.webview);
    this.panel.webview.onDidReceiveMessage((message: unknown) => {
      this.messageEmitter.fire(message);
    });
    this.panel.onDidChangeViewState(() => {
      this.visibilityEmitter.fire(this.panel?.visible ?? false);
    });
    this.panel.onDidDispose(() => {
      this.panel = undefined;
      this.state = undefined;
      this.visibilityEmitter.fire(false);
    });

    this.postState();
  }

  setState(state: FindRunsState): void {
    this.state = state;
    this.postState();
  }

  postError(message: string): void {
    if (this.panel === undefined) {
      return;
    }
    const payload: HostToFindRuns = { type: 'error', message };
    void this.panel.webview.postMessage(payload);
  }

  dispose(): void {
    this.panel?.dispose();
    this.messageEmitter.dispose();
    this.visibilityEmitter.dispose();
    this.panel = undefined;
    this.state = undefined;
  }

  private postState(): void {
    if (this.panel === undefined || this.state === undefined) {
      return;
    }
    const payload: HostToFindRuns = { type: 'state', state: this.state };
    void this.panel.webview.postMessage(payload);
  }

  private html(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(
        this.extensionUri,
        'dist',
        'webview',
        'find-runs.js',
      ),
    );
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(
        this.extensionUri,
        'dist',
        'media',
        'find-runs.css',
      ),
    );
    const nonce = randomBytes(16).toString('hex');

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
  <link rel="stylesheet" href="${styleUri}">
  <title>Code Painter: Find Runs</title>
</head>
<body>
  <div id="error-banner" class="error-banner" hidden></div>
  <div id="app" class="find-runs-root"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
