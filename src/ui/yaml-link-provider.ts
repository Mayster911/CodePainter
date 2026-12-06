import * as vscode from 'vscode';
import { buildYamlLinks, type YamlLink } from '../model/yaml-links';
import type { ProjectService } from '../services/project-service';
import { Commands } from '../shared/commands';

function sameUri(a: vscode.Uri, b: vscode.Uri): boolean {
  return a.toString().toLowerCase() === b.toString().toLowerCase();
}

/**
 * Document links for the root codepainter.yaml. File-path keys open the file;
 * each run's start..end block opens and selects that range.
 */
export class YamlLinkProvider
  implements vscode.DocumentLinkProvider, vscode.Disposable
{
  private cachedKey: string | undefined;
  private cachedLinks: YamlLink[] = [];

  constructor(private readonly projectService: ProjectService) {}

  provideDocumentLinks(
    document: vscode.TextDocument,
    token: vscode.CancellationToken,
  ): vscode.DocumentLink[] {
    const state = this.projectService.getState();
    if (
      (state.kind !== 'ready' && state.kind !== 'invalid-config') ||
      !sameUri(document.uri, state.config)
    ) {
      return [];
    }
    if (token.isCancellationRequested) {
      return [];
    }

    const key = `${document.version}:${state.config.toString()}`;
    if (key !== this.cachedKey) {
      this.cachedKey = key;
      this.cachedLinks = buildYamlLinks(document.getText());
    }

    const root = state.root;
    const links: vscode.DocumentLink[] = [];
    for (const link of this.cachedLinks) {
      const range = new vscode.Range(
        document.positionAt(link.start),
        document.positionAt(link.end),
      );

      if (link.kind === 'file') {
        const target = vscode.Uri.joinPath(root, link.path);
        const documentLink = new vscode.DocumentLink(range, target);
        documentLink.tooltip = `Open ${link.path}`;
        links.push(documentLink);
        continue;
      }

      const documentLink = new vscode.DocumentLink(range);
      const start = `${link.runStart.line}:${link.runStart.column}`;
      const end = `${link.runEnd.line}:${link.runEnd.column}`;
      documentLink.tooltip = `Open ${link.path} at ${start}–${end}`;
      const argument = {
        path: link.path,
        start: link.runStart,
        end: link.runEnd,
      };
      documentLink.target = vscode.Uri.parse(
        `command:${Commands.revealRun}?${encodeURIComponent(
          JSON.stringify([argument]),
        )}`,
      );
      links.push(documentLink);
    }

    return links;
  }
  dispose(): void {
    this.cachedKey = undefined;
    this.cachedLinks = [];
  }
}
