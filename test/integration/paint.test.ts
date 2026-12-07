import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { parse } from 'yaml';
import { writeWorkspaceFile } from './helpers';

const EXTENSION_ID = 'codepainter.codepainter';
const CONFIG_FILE = 'codepainter.yaml';

const TAG_A = '1a1a1a1a-1111-4111-8111-111111111111';
const TAG_B = '2b2b2b2b-2222-4222-8222-222222222222';
const PERSPECTIVE_A = 'a0a0a0a0-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const TARGET_FILE = 'paint-mode-target.ts';
const TARGET_TEXT = 'const alpha = 1;\nconst beta = 2;\n';

interface PositionLike {
  line: number;
  column: number;
}

interface StoredRunLike {
  tagId: string;
  start: PositionLike;
  end: PositionLike;
}

interface TagLike {
  id: string;
  meaning: string;
  color: string;
}

interface PerspectiveLike {
  id: string;
  name: string;
  tags: TagLike[];
}

interface ProjectStateLike {
  kind: string;
  project?: { perspectives: PerspectiveLike[] };
}

interface ApiLike {
  projectService: {
    getState(): ProjectStateLike;
    discover(force?: boolean): Promise<ProjectStateLike>;
    isEligibleDocument(document: vscode.TextDocument): boolean;
    relativePath(uri: vscode.Uri): string | null;
  };
  projectStore: {
    clear(): void;
    isDirty(): boolean;
    getRuns(perspectiveId: string, path: string): StoredRunLike[];
  };
  saveCoordinator: {
    save(): Promise<boolean>;
    saveProject(): Promise<boolean>;
  };
  activePerspectiveService: {
    setActivePerspective(id: string | undefined): void;
    getActivePerspectiveId(): string | undefined;
  };
  activeTagService: {
    getActiveTagId(): string | undefined;
    setActiveTag(id: string): void;
  };
  tagNavigationController: {
    selectByIndex(index: unknown): Promise<boolean>;
    next(): Promise<boolean>;
    previous(): Promise<boolean>;
  };
  undoController: {
    canUndoCurrent(): boolean;
    canRedoCurrent(): boolean;
  };
  paintController: {
    applyTag(): Promise<boolean>;
    undoPaint(): Promise<boolean>;
    redoPaint(): Promise<boolean>;
  };
  paintModeController: {
    isActive(): boolean;
    refresh(): Promise<void>;
  };
  renderController: {
    computeSpans(
      document: vscode.TextDocument,
    ): Map<string, Array<{ start: number; end: number }>>;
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

async function read(uri: vscode.Uri): Promise<string> {
  return new TextDecoder('utf-8').decode(await vscode.workspace.fs.readFile(uri));
}

async function parsedConfig(): Promise<ParsedConfig> {
  return parse(await read(configUri())) as ParsedConfig;
}

async function resetWorkspace(): Promise<void> {
  const instance = await api();
  instance.projectStore.clear();
  instance.activePerspectiveService.setActivePerspective(undefined);
  await write(configUri(), validConfig());
  await write(fileUri(TARGET_FILE), TARGET_TEXT);
  const state = await instance.projectService.discover(true);
  assert.equal(state.kind, 'ready');
}

function rangesFor(
  spans: Map<string, Array<{ start: number; end: number }>>,
  tagId: string,
): Array<{ start: number; end: number }> {
  return spans.get(tagId) ?? [];
}

async function settlePaintMode(instance: ApiLike, active: boolean): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await instance.paintModeController.refresh();
    if (instance.paintModeController.isActive() === active) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(
    instance.paintModeController.isActive(),
    active,
    'paint mode did not reach the expected state',
  );
}

async function leavePaintMode(instance: ApiLike): Promise<void> {
  await vscode.commands.executeCommand('workbench.action.closeSidebar');
  await settlePaintMode(instance, false);
}

async function enterPaintMode(instance: ApiLike): Promise<void> {
  await vscode.commands.executeCommand('codepainter.palette.focus');
  await settlePaintMode(instance, true);
}

async function openEditorWithSelection(
  start: number,
  end: number,
): Promise<vscode.TextEditor> {
  const document = await vscode.workspace.openTextDocument(fileUri(TARGET_FILE));
  const editor = await vscode.window.showTextDocument(document);
  editor.selection = new vscode.Selection(
    document.positionAt(start),
    document.positionAt(end),
  );
  assert.equal(vscode.window.activeTextEditor, editor);
  return editor;
}

suite('Code Painter Phase 4 painting', () => {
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
    const instance = await api();
    instance.activePerspectiveService.setActivePerspective(PERSPECTIVE_A);
    instance.activeTagService.setActiveTag(TAG_B);
    await leavePaintMode(instance);
  });

  test('refuses to apply a tag while paint mode is off', async () => {
    const instance = await api();
    await openEditorWithSelection(6, 11);

    assert.equal(instance.paintModeController.isActive(), false);
    assert.equal(await instance.paintController.applyTag(), false);
    assert.equal(instance.projectStore.isDirty(), false);
    assert.equal(
      instance.projectStore.getRuns(PERSPECTIVE_A, TARGET_FILE).length,
      2,
    );
  });

  test('selects tags by number and cycles through them', async () => {
    const instance = await api();
    await openEditorWithSelection(6, 11);

    assert.equal(await instance.tagNavigationController.selectByIndex(0), true);
    assert.equal(instance.activeTagService.getActiveTagId(), 'none');

    assert.equal(await instance.tagNavigationController.next(), true);
    assert.equal(instance.activeTagService.getActiveTagId(), TAG_A);

    assert.equal(await instance.tagNavigationController.next(), true);
    assert.equal(instance.activeTagService.getActiveTagId(), TAG_B);

    assert.equal(await instance.tagNavigationController.previous(), true);
    assert.equal(instance.activeTagService.getActiveTagId(), TAG_A);

    assert.equal(
      await instance.tagNavigationController.selectByIndex(99),
      false,
    );
  });

  test('applies the active tag to the selection and undoes/redoes it', async () => {
    const instance = await api();
    const editor = await openEditorWithSelection(6, 11);
    await enterPaintMode(instance);

    const applied = await instance.paintController.applyTag();
    assert.equal(applied, true);
    assert.equal(instance.projectStore.isDirty(), true);
    assert.equal(instance.undoController.canUndoCurrent(), true);
    assert.equal(instance.undoController.canRedoCurrent(), false);

    let spans = instance.renderController.computeSpans(editor.document);
    assert.deepEqual(rangesFor(spans, TAG_B), [
      { start: 6, end: 11 },
      { start: 17, end: 22 },
    ]);

    const undone = await instance.paintController.undoPaint();
    assert.equal(undone, true);
    assert.equal(instance.undoController.canUndoCurrent(), false);
    assert.equal(instance.undoController.canRedoCurrent(), true);

    spans = instance.renderController.computeSpans(editor.document);
    assert.deepEqual(rangesFor(spans, TAG_B), [{ start: 17, end: 22 }]);

    const redone = await instance.paintController.redoPaint();
    assert.equal(redone, true);
    assert.equal(instance.undoController.canUndoCurrent(), true);
    assert.equal(instance.undoController.canRedoCurrent(), false);

    spans = instance.renderController.computeSpans(editor.document);
    assert.deepEqual(rangesFor(spans, TAG_B), [
      { start: 6, end: 11 },
      { start: 17, end: 22 },
    ]);
  });

  test('a repeated apply is a no-op and creates no undo entry', async () => {
    const instance = await api();
    await openEditorWithSelection(6, 11);
    await enterPaintMode(instance);

    assert.equal(await instance.paintController.applyTag(), true);
    assert.equal(await instance.paintController.applyTag(), false);
    assert.equal(instance.undoController.canUndoCurrent(), true);

    assert.equal(await instance.paintController.undoPaint(), true);
    assert.equal(instance.undoController.canUndoCurrent(), false);
  });

  test('No Tag erases painted runs', async () => {
    const instance = await api();
    const editor = await openEditorWithSelection(0, 5);
    await enterPaintMode(instance);

    instance.activeTagService.setActiveTag('none');
    assert.equal(instance.activeTagService.getActiveTagId(), 'none');

    assert.equal(await instance.paintController.applyTag(), true);
    const spans = instance.renderController.computeSpans(editor.document);
    assert.deepEqual(rangesFor(spans, TAG_A), []);
    assert.deepEqual(rangesFor(spans, TAG_B), [{ start: 17, end: 22 }]);

    assert.equal(await instance.paintController.undoPaint(), true);
    const restored = instance.renderController.computeSpans(editor.document);
    assert.deepEqual(rangesFor(restored, TAG_A), [{ start: 0, end: 5 }]);
  });

  test('saves painted runs to codepainter.yaml', async () => {
    const instance = await api();
    await openEditorWithSelection(6, 11);
    await enterPaintMode(instance);
    assert.equal(await instance.paintController.applyTag(), true);

    assert.equal(await instance.saveCoordinator.save(), true);
    assert.equal(instance.projectStore.isDirty(), false);

    const config = await parsedConfig();
    const perspective = config.perspectives.find(
      (candidate) => candidate.id === PERSPECTIVE_A,
    );
    assert.ok(perspective, 'expected the perspective in the YAML');
    const runs = perspective.files[TARGET_FILE]?.runs ?? [];
    assert.deepEqual(
      runs.map((run) => run.tag),
      [TAG_A, TAG_B, TAG_B],
    );
    assert.deepEqual(runs[1], {
      tag: TAG_B,
      start: { line: 1, column: 7 },
      end: { line: 1, column: 11 },
    });
  });
});
