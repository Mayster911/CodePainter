import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type {
  HostToPerspectiveEditor,
  PerspectiveEditorState,
} from '../shared/messages';

/**
 * The Perspective editor webview panel. The controller owns the state; the
 * panel only hosts the webview, posts snapshots, and forwards messages.
 */
export class PerspectiveEditorPanel implements vscode.Disposable {
  public static readonly viewType = 'codepainter.perspectiveEditor';

  private panel: vscode.WebviewPanel | undefined;
  private state: PerspectiveEditorState | undefined;
  private readonly messageEmitter = new vscode.EventEmitter<unknown>();

  readonly onDidReceiveMessage = this.messageEmitter.event;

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
      PerspectiveEditorPanel.viewType,
      'Code Painter Perspectives',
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
    this.panel.onDidDispose(() => {
      this.panel = undefined;
      this.state = undefined;
    });

    this.postState();
  }

  setState(state: PerspectiveEditorState): void {
    this.state = state;
    this.postState();
  }

  postError(message: string): void {
    if (this.panel === undefined) {
      return;
    }
    const payload: HostToPerspectiveEditor = { type: 'error', message };
    void this.panel.webview.postMessage(payload);
  }

  dispose(): void {
    this.messageEmitter.dispose();
    this.panel?.dispose();
    this.panel = undefined;
    this.state = undefined;
  }

  private postState(): void {
    if (this.panel === undefined || this.state === undefined) {
      return;
    }
    const payload: HostToPerspectiveEditor = {
      type: 'state',
      state: this.state,
    };
    void this.panel.webview.postMessage(payload);
  }

  private html(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(
        this.extensionUri,
        'dist',
        'webview',
        'perspective.js',
      ),
    );
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(
        this.extensionUri,
        'dist',
        'media',
        'perspective.css',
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
  <title>Code Painter Perspectives</title>
</head>
<body>
  <div id="error-banner" class="error-banner" hidden></div>
  <div id="app" class="editor-root"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
