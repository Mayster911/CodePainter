import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { parse } from 'yaml';

const EXTENSION_ID = 'codepainter.codepainter';
const CONFIG_FILE = 'codepainter.yaml';

const TAG_A = '1a1a1a1a-1111-4111-8111-111111111111';
const TAG_B = '2b2b2b2b-2222-4222-8222-222222222222';
const PERSPECTIVE_A = 'a0a0a0a0-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const FILE_A = 'bulk-a.ts';
const FILE_B = 'bulk-b.ts';
const FILE_EMPTY = 'bulk-empty.ts';
const FILE_FULL = 'bulk-full.ts';

const TEXT_A = 'alpha beta\n';
const TEXT_B = 'gamma\n';
const TEXT_EMPTY = '';
const TEXT_FULL = 'delta';

interface PositionLike {
  line: number;
  column: number;
}

interface StoredRunLike {
  tagId: string;
  start: PositionLike;
  end: PositionLike;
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
    isDirty(): boolean;
    getRuns(perspectiveId: string, path: string): StoredRunLike[];
  };
  activePerspectiveService: {
    setActivePerspective(id: string | undefined): void;
  };
  bulkTagController: {
    applyBulkTag(
      perspectiveId: string,
      tagId: string,
      token?: vscode.CancellationToken,
    ): Promise<boolean>;
    undoBulkTag(): Promise<boolean>;
    canUndoBulk(): boolean;
  };
}

interface ParsedRun {
  tag: string;
  start: PositionLike;
  end: PositionLike;
}

interface ParsedConfig {
  perspectives: Array<{
    id: string;
    files: Record<string, { runs: ParsedRun[] }>;
  }>;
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
      ${FILE_A}:
        runs:
          - tag: ${TAG_A}
            start: { line: 1, column: 1 }
            end: { line: 1, column: 5 }
      ${FILE_FULL}:
        runs:
          - tag: ${TAG_B}
            start: { line: 1, column: 1 }
            end: { line: 1, column: 5 }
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
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(text));
}

async function read(uri: vscode.Uri): Promise<string> {
  return new TextDecoder('utf-8').decode(await vscode.workspace.fs.readFile(uri));
}

async function parsedConfig(): Promise<ParsedConfig> {
  return parse(await read(configUri())) as ParsedConfig;
}

async function revertOpenConfig(): Promise<void> {
  const document = vscode.workspace.textDocuments.find(
    (candidate) => candidate.uri.toString() === configUri().toString(),
  );
  if (document === undefined) {
    return;
  }
  await vscode.window.showTextDocument(document);
  await vscode.commands.executeCommand('workbench.action.files.revert');
}

async function resetWorkspace(): Promise<void> {
  const instance = await api();
  instance.projectStore.clear();
  instance.activePerspectiveService.setActivePerspective(undefined);
  await write(configUri(), validConfig());
  await revertOpenConfig();
  await write(fileUri(FILE_A), TEXT_A);
  await write(fileUri(FILE_B), TEXT_B);
  await write(fileUri(FILE_EMPTY), TEXT_EMPTY);
  await write(fileUri(FILE_FULL), TEXT_FULL);
  const state = await instance.projectService.discover(true);
  assert.equal(state.kind, 'ready');
  instance.activePerspectiveService.setActivePerspective(PERSPECTIVE_A);
}

function runsFor(
  config: ParsedConfig,
  path: string,
): ParsedRun[] {
  const perspective = config.perspectives.find(
    (candidate) => candidate.id === PERSPECTIVE_A,
  );
  assert.ok(perspective, 'missing perspective');
  return perspective.files[path]?.runs ?? [];
}

function run(tag: string, line: number, column: number, endColumn: number): StoredRunLike {
  return {
    tagId: tag,
    start: { line, column },
    end: { line, column: endColumn },
  };
}

suite('Code Painter Phase 6 bulk tagging', () => {
  suiteSetup(async () => {
    await remove(configUri());
    await resetWorkspace();
  });

  suiteTeardown(async () => {
    await remove(configUri());
    for (const name of [FILE_A, FILE_B, FILE_EMPTY, FILE_FULL]) {
      await remove(fileUri(name));
    }
    const instance = await api();
    instance.projectStore.clear();
    await instance.projectService.discover();
  });

  setup(async () => {
    await resetWorkspace();
  });

  test('fills untagged spans, preserves existing runs, and skips empty/full files', async () => {
    const instance = await api();
    const applied = await instance.bulkTagController.applyBulkTag(
      PERSPECTIVE_A,
      TAG_B,
    );
    assert.equal(applied, true);
    assert.equal(instance.projectStore.isDirty(), false);
    assert.equal(instance.bulkTagController.canUndoBulk(), true);

    assert.deepEqual(
      instance.projectStore.getRuns(PERSPECTIVE_A, FILE_A),
      [run(TAG_A, 1, 1, 5), run(TAG_B, 1, 7, 10)],
    );
    assert.deepEqual(
      instance.projectStore.getRuns(PERSPECTIVE_A, FILE_B),
      [run(TAG_B, 1, 1, 5)],
    );
    assert.deepEqual(
      instance.projectStore.getRuns(PERSPECTIVE_A, FILE_EMPTY),
      [],
    );
    assert.deepEqual(
      instance.projectStore.getRuns(PERSPECTIVE_A, FILE_FULL),
      [run(TAG_B, 1, 1, 5)],
    );

    const config = await parsedConfig();
    assert.deepEqual(runsFor(config, FILE_A).map((entry) => entry.tag), [
      TAG_A,
      TAG_B,
    ]);
    assert.equal(runsFor(config, FILE_B).length, 1);
    assert.equal(runsFor(config, FILE_FULL).length, 1);
  });

  test('cancellation leaves the project unchanged', async () => {
    const instance = await api();
    const controller = new vscode.CancellationTokenSource();
    controller.cancel();
    try {
      const applied = await instance.bulkTagController.applyBulkTag(
        PERSPECTIVE_A,
        TAG_B,
        controller.token,
      );
      assert.equal(applied, false);
    } finally {
      controller.dispose();
    }

    assert.equal(instance.projectStore.isDirty(), false);
    assert.deepEqual(
      instance.projectStore.getRuns(PERSPECTIVE_A, FILE_A),
      [run(TAG_A, 1, 1, 5)],
    );
    assert.deepEqual(
      instance.projectStore.getRuns(PERSPECTIVE_A, FILE_B),
      [],
    );
    assert.equal(instance.bulkTagController.canUndoBulk(), false);
  });

  test('undo restores the previous files map exactly', async () => {
    const instance = await api();
    const before = {
      a: instance.projectStore.getRuns(PERSPECTIVE_A, FILE_A),
      b: instance.projectStore.getRuns(PERSPECTIVE_A, FILE_B),
      full: instance.projectStore.getRuns(PERSPECTIVE_A, FILE_FULL),
    };

    assert.equal(
      await instance.bulkTagController.applyBulkTag(PERSPECTIVE_A, TAG_B),
      true,
    );
    assert.equal(instance.bulkTagController.canUndoBulk(), true);

    assert.equal(await instance.bulkTagController.undoBulkTag(), true);
    assert.equal(instance.bulkTagController.canUndoBulk(), false);
    assert.equal(instance.projectStore.isDirty(), true);

    assert.deepEqual(
      instance.projectStore.getRuns(PERSPECTIVE_A, FILE_A),
      before.a,
    );
    assert.deepEqual(
      instance.projectStore.getRuns(PERSPECTIVE_A, FILE_B),
      before.b,
    );
    assert.deepEqual(
      instance.projectStore.getRuns(PERSPECTIVE_A, FILE_FULL),
      before.full,
    );
  });

  test('save failure keeps the result in memory and dirty', async () => {
    const instance = await api();
    const document = await vscode.workspace.openTextDocument(configUri());
    const edit = new vscode.WorkspaceEdit();
    edit.insert(configUri(), new vscode.Position(0, 0), '# unsaved\n');
    assert.equal(await vscode.workspace.applyEdit(edit), true);
    assert.equal(document.isDirty, true);

    try {
      const applied = await instance.bulkTagController.applyBulkTag(
        PERSPECTIVE_A,
        TAG_B,
      );
      assert.equal(applied, true);
      assert.equal(instance.projectStore.isDirty(), true);
      assert.deepEqual(
        instance.projectStore.getRuns(PERSPECTIVE_A, FILE_B),
        [run(TAG_B, 1, 1, 5)],
      );
      assert.equal(instance.bulkTagController.canUndoBulk(), true);
    } finally {
      const diskText = await read(configUri());
      const revert = new vscode.WorkspaceEdit();
      revert.replace(
        configUri(),
        new vscode.Range(
          new vscode.Position(0, 0),
          document.positionAt(document.getText().length),
        ),
        diskText,
      );
      assert.equal(await vscode.workspace.applyEdit(revert), true);
      assert.equal(await document.save(), true);
    }

    assert.equal(document.isDirty, false);
  });
});
