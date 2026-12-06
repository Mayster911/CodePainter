import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type { ProjectState } from '../services/project-service';

export interface PaletteStatus {
  title: string;
  detail?: string;
}

/** Minimal Phase 2 status surface; the full palette arrives in Phase 4. */
export function statusForProjectState(
  state: ProjectState,
  dirty: boolean,
): PaletteStatus {
  switch (state.kind) {
    case 'no-folder':
      return {
        title: 'No folder open',
        detail: 'Open a single folder to use Code Painter.',
      };
    case 'multi-root':
      return {
        title: 'Multi-root workspace',
        detail: 'Code Painter supports a single-folder workspace only.',
      };
    case 'no-config':
      return {
        title: 'No codepainter.yaml',
        detail: 'Run "Code Painter: Initialize Project" to create one.',
      };
    case 'nested-config': {
      const paths = state.nested
        .map((uri) => vscode.workspace.asRelativePath(uri, false))
        .join(', ');
      return {
        title: 'Nested codepainter.yaml found',
        detail: `Open one of these subfolders: ${paths}`,
      };
    }
    case 'invalid-config':
      return {
        title: 'Invalid codepainter.yaml',
        detail: `${state.message}${state.line !== undefined ? ` (line ${state.line})` : ''}`,
      };
    case 'ready': {
      const names = state.project.perspectives
        .map((perspective) => perspective.name)
        .join(', ');
      const nested =
        state.nestedConfigs.length > 0
          ? ` Nested codepainter.yaml also exists: ${state.nestedConfigs
              .map((uri) => vscode.workspace.asRelativePath(uri, false))
              .join(', ')}.`
          : '';
      return {
        title: 'Project ready',
        detail: `${names.length > 0 ? names : 'No perspectives yet.'}${dirty ? ' • Unsaved changes' : ''}${nested}`,
      };
    }
  }
}

/**
 * Phase 0 placeholder for the Code Painter palette.
 * The full tag grid and message protocol arrive in Phase 4.
 */
export class PaletteView implements vscode.WebviewViewProvider {
  public static readonly viewType = 'codepainter.palette';

  private view: vscode.WebviewView | undefined;
  private status: PaletteStatus = {
    title: 'Code Painter',
    detail: 'Loading…',
  };

  constructor(private readonly extensionUri: vscode.Uri) {}

  setStatus(status: PaletteStatus): void {
    this.status = status;
    this.postStatus();
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;

    const distMedia = vscode.Uri.joinPath(this.extensionUri, 'dist', 'media');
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
  <div id="root" class="placeholder">
    <h2 id="status-title">Code Painter</h2>
    <p id="status-detail">Loading…</p>
  </div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;

    webviewView.webview.onDidReceiveMessage((message: unknown) => {
      if (
        typeof message === 'object' &&
        message !== null &&
        (message as { type?: unknown }).type === 'ready'
      ) {
        this.postStatus();
      }
    });

    webviewView.onDidDispose(() => {
      if (this.view === webviewView) {
        this.view = undefined;
      }
    });
  }

  private postStatus(): void {
    if (this.view !== undefined) {
      void this.view.webview.postMessage({
        type: 'status',
        ...this.status,
      });
    }
  }
}
