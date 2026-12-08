import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { writeWorkspaceFile } from './helpers';

const EXTENSION_ID = 'codepainter.codepainter';
const CONFIG_FILE = 'codepainter.yaml';
const TARGET_FILE = 'phase5-target.ts';
const TARGET_TEXT = 'const alpha = 1;\nconst beta = 2;\n';

const TAG_A = '1a1a1a1a-1111-4111-8111-111111111111';
const TAG_B = '2b2b2b2b-2222-4222-8222-222222222222';
const PERSPECTIVE_A = 'a0a0a0a0-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

interface TagLike {
  id: string;
  meaning: string;
  color: string;
}

interface ProjectStateLike {
  kind: string;
}

interface ApiLike {
  projectService: {
    getState(): ProjectStateLike;
    discover(force?: boolean): Promise<ProjectStateLike>;
  };
  projectStore: {
    clear(): void;
  };
  activePerspectiveService: {
    setActivePerspective(id: string | undefined): void;
  };
  runsTree: {
    getChildren(element?: unknown): unknown[];
  };
  yamlLinkProvider: {
    provideDocumentLinks(
      document: vscode.TextDocument,
      token: vscode.CancellationToken,
    ): vscode.DocumentLink[];
  };
  perspectiveController: {
    buildState(): {
      ready: boolean;
      fileExtensions: string[];
      perspectives: Array<{
        id: string;
        name: string;
        tags: TagLike[];
        overlaps: Array<{ a: string; b: string }>;
      }>;
    };
  };
}

function rootUri(): vscode.Uri {
  const folders = vscode.workspace.workspaceFolders;
  assert.ok(folders && folders.length === 1, 'expected a single workspace folder');
  return folders[0]!.uri;
}

function configUri(): vscode.Uri {
  return vscode.Uri.joinPath(rootUri(), CONFIG_FILE);
}

function fileUri(name: string): vscode.Uri {
  return vscode.Uri.joinPath(rootUri(), name);
}

function validConfig(): string {
  return `version: 1
file-extensions:
  - ts
perspectives:
  - id: ${PERSPECTIVE_A}
    name: Review
    tags:
      - id: ${TAG_A}
        meaning: Reviewed
        color: "#5CB85C80"
      - id: ${TAG_B}
        meaning: Question
        color: "#D9534F80"
    allowed-tag-overlaps: []
    files:
      ${TARGET_FILE}:
        runs:
          - tag: ${TAG_A}
            start: { line: 1, column: 1 }
            end: { line: 1, column: 5 }
          - tag: ${TAG_B}
            start: { line: 2, column: 1 }
            end: { line: 2, column: 5 }
`;
}

async function api(): Promise<ApiLike> {
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  assert.ok(extension, 'extension should be discoverable');
  await extension.activate();
  return extension.exports as ApiLike;
}

async function remove(uri: vscode.Uri): Promise<void> {
  try {
    await vscode.workspace.fs.delete(uri, { useTrash: false, recursive: true });
  } catch {
    // Already absent.
  }
}

async function write(uri: vscode.Uri, text: string): Promise<void> {
  await writeWorkspaceFile(uri, text);
}

async function resetWorkspace(): Promise<void> {
  const instance = await api();
  instance.projectStore.clear();
  instance.activePerspectiveService.setActivePerspective(undefined);
  await write(configUri(), validConfig());
  await write(fileUri(TARGET_FILE), TARGET_TEXT);
  const state = await instance.projectService.discover(true);
  assert.equal(state.kind, 'ready');
  instance.activePerspectiveService.setActivePerspective(PERSPECTIVE_A);
}

async function openTarget(): Promise<vscode.TextEditor> {
  const document = await vscode.workspace.openTextDocument(fileUri(TARGET_FILE));
  return vscode.window.showTextDocument(document);
}

interface TreeItemLike {
  label?: string;
  description?: string;
  command?: vscode.Command;
}

suite('Code Painter Phase 5 runs tree and YAML links', () => {
  suiteSetup(async () => {
    await remove(configUri());
    await resetWorkspace();
  });

  suiteTeardown(async () => {
    await remove(configUri());
    await remove(fileUri(TARGET_FILE));
    (await api()).projectStore.clear();
    await (await api()).projectService.discover();
  });

  setup(async () => {
    await resetWorkspace();
  });

  test('groups the active file by explicit tag', async () => {
    const instance = await api();
    await openTarget();

    const groups = instance.runsTree.getChildren() as TreeItemLike[];
    assert.equal(groups.length, 2);
    assert.equal(groups[0]?.label, 'Reviewed');
    assert.equal(groups[0]?.description, '1 run');
    assert.equal(groups[1]?.label, 'Question');

    const runs = instance.runsTree.getChildren(groups[0]) as TreeItemLike[];
    assert.equal(runs.length, 1);
    assert.equal(runs[0]?.label, '1:1–1:5');
    assert.equal(runs[0]?.description, 'const');
    assert.equal(
      runs[0]?.command?.command,
      'codepainter.revealRun',
      'run items should reveal their range',
    );
  });

  test('provides file and run document links for the root config', async () => {
    const instance = await api();
    const document = await vscode.workspace.openTextDocument(configUri());
    const source = new vscode.CancellationTokenSource();
    try {
      const links = instance.yamlLinkProvider.provideDocumentLinks(
        document,
        source.token,
      );
      assert.equal(links.length, 3);

      const fileLink = links.find(
        (link) => link.target?.scheme === 'file',
      );
      assert.ok(fileLink, 'expected a file link');
      assert.equal(fileLink.target?.path.endsWith(TARGET_FILE), true);

      const runLinks = links.filter(
        (link) => link.target?.scheme === 'command',
      );
      assert.equal(runLinks.length, 2);
      for (const link of runLinks) {
        const text = document.getText(link.range);
        assert.ok(text.startsWith('start:'));
        assert.ok(text.includes('end:'));
      }
    } finally {
      source.dispose();
    }
  });

  test('reveals a stored run through the command', async () => {
    const instance = await api();
    await openTarget();

    await vscode.commands.executeCommand('codepainter.revealRun', {
      path: TARGET_FILE,
      start: { line: 2, column: 1 },
      end: { line: 2, column: 5 },
    });

    const editor = vscode.window.activeTextEditor;
    assert.ok(editor, 'expected an active editor');
    assert.equal(editor.document.uri.toString(), fileUri(TARGET_FILE).toString());
    assert.equal(editor.selection.start.line, 1);
    assert.equal(editor.selection.start.character, 0);
    assert.equal(editor.selection.end.line, 1);
    assert.equal(editor.selection.end.character, 5);
  });

  test('reports perspectives, tags, and overlaps to the editor', async () => {
    const instance = await api();
    const state = instance.perspectiveController.buildState();

    assert.equal(state.ready, true);
    assert.deepEqual(state.fileExtensions, ['ts']);
    assert.equal(state.perspectives.length, 1);
    const perspective = state.perspectives[0];
    assert.ok(perspective);
    assert.equal(perspective.name, 'Review');
    assert.deepEqual(
      perspective.tags.map((tag) => tag.id),
      ['none', TAG_A, TAG_B],
    );
    assert.deepEqual(perspective.overlaps, []);
  });
});
