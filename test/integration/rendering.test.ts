import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { parse } from 'yaml';
import { writeWorkspaceFile } from './helpers';

const EXTENSION_ID = 'codepainter.codepainter';
const CONFIG_FILE = 'codepainter.yaml';

const TAG_A = '1a1a1a1a-1111-4111-8111-111111111111';
const TAG_B = '2b2b2b2b-2222-4222-8222-222222222222';
const TAG_C = '3c3c3c3c-3333-4333-8333-333333333333';
const PERSPECTIVE_A = 'a0a0a0a0-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PERSPECTIVE_B = 'b0b0b0b0-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const TARGET_FILE = 'paint-target.ts';
const CRLF_FILE = 'crlf-target.ts';
const RENAME_SOURCE = 'rename-source.ts';
const RENAME_TARGET = 'rename-target.ts';

const TARGET_TEXT = 'const alpha = 1;\nconst beta = 2;\n';
const CRLF_TEXT = 'one\r\ntwo\r\n';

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
  root?: vscode.Uri;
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
    saveProject(): Promise<boolean>;
  };
  activePerspectiveService: {
    setActivePerspective(id: string | undefined): void;
    getActivePerspectiveId(): string | undefined;
    getActivePerspective(): PerspectiveLike | undefined;
  };
  activeTagService: {
    getActiveTagId(): string | undefined;
    setActiveTag(id: string): void;
  };
  renderController: {
    computeSpans(
      document: vscode.TextDocument,
    ): Map<string, Array<{ start: number; end: number }>>;
  };
  fileEventController: {
    handleRename(oldUri: vscode.Uri, newUri: vscode.Uri): void;
    handleDelete(uri: vscode.Uri): void;
  };
}

interface ParsedRun {
  tag: string;
  start: PositionLike;
  end: PositionLike;
}

interface ParsedConfig {
  'file-extensions': string[];
  perspectives: Array<{
    id: string;
    name: string;
    tags: TagLike[];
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
      ${CRLF_FILE}:
        runs:
          - tag: ${TAG_A}
            start: { line: 2, column: 1 }
            end: { line: 2, column: 3 }
      ${RENAME_SOURCE}:
        runs:
          - tag: ${TAG_A}
            start: { line: 1, column: 1 }
            end: { line: 1, column: 1 }
  - id: ${PERSPECTIVE_B}
    name: Notes
    tags:
      - id: ${TAG_C}
        meaning: Important
        color: "#337AB780"
    allowed-tag-overlaps: []
    files:
      ${TARGET_FILE}:
        runs:
          - tag: ${TAG_C}
            start: { line: 1, column: 7 }
            end: { line: 1, column: 11 }
`;
}

async function api(): Promise<ApiLike> {
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  assert.ok(extension, 'extension should be discoverable');
  await extension.activate();
  return extension.exports as ApiLike;
}

function staleRunConfig(): string {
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
    allowed-tag-overlaps: []
    files:
      ${TARGET_FILE}:
        runs:
          - tag: ${TAG_A}
            start: { line: 99, column: 1 }
            end: { line: 99, column: 2 }
`;
}

async function refresh(force = false): Promise<ProjectStateLike> {
  return (await api()).projectService.discover(force);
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

async function waitFor<T>(
  predicate: () => T | null | undefined | false,
  label: string,
  timeoutMs = 5000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = predicate();
    if (value) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for ${label}.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function waitForAsync<T>(
  predicate: () => Promise<T | null | undefined | false>,
  label: string,
  timeoutMs = 5000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await predicate();
    if (value) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for ${label}.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function resetWorkspace(): Promise<void> {
  const instance = await api();
  instance.projectStore.clear();
  instance.activePerspectiveService.setActivePerspective(undefined);
  await write(configUri(), validConfig());
  await write(fileUri(TARGET_FILE), TARGET_TEXT);
  await write(fileUri(CRLF_FILE), CRLF_TEXT);
  await write(fileUri(RENAME_SOURCE), 'ab\n');
  await remove(fileUri(RENAME_TARGET));
  const state = await refresh(true);
  assert.equal(state.kind, 'ready');
  // Active tags are persisted per perspective across suites. Pin the defaults
  // this suite asserts so its result does not depend on test order.
  instance.activePerspectiveService.setActivePerspective(PERSPECTIVE_A);
  instance.activeTagService.setActiveTag(TAG_A);
  instance.activePerspectiveService.setActivePerspective(PERSPECTIVE_B);
  instance.activeTagService.setActiveTag(TAG_C);
  instance.activePerspectiveService.setActivePerspective(undefined);
}

async function openDocument(name: string): Promise<vscode.TextDocument> {
  return vscode.workspace.openTextDocument(fileUri(name));
}

async function applyInsert(
  document: vscode.TextDocument,
  offset: number,
  text: string,
): Promise<void> {
  const edit = new vscode.WorkspaceEdit();
  const position = document.positionAt(offset);
  edit.insert(document.uri, position, text);
  const applied = await vscode.workspace.applyEdit(edit);
  assert.ok(applied, 'expected the insert edit to apply');
}

async function applyDelete(
  document: vscode.TextDocument,
  start: number,
  end: number,
): Promise<void> {
  const edit = new vscode.WorkspaceEdit();
  edit.delete(
    document.uri,
    new vscode.Range(document.positionAt(start), document.positionAt(end)),
  );
  const applied = await vscode.workspace.applyEdit(edit);
  assert.ok(applied, 'expected the delete edit to apply');
}

function runsFor(
  config: ParsedConfig,
  perspectiveId: string,
  path: string,
): ParsedRun[] {
  const perspective = config.perspectives.find(
    (candidate) => candidate.id === perspectiveId,
  );
  assert.ok(perspective, `missing perspective ${perspectiveId}`);
  return perspective.files[path]?.runs ?? [];
}

function rangesFor(
  spans: Map<string, Array<{ start: number; end: number }>>,
  tagId: string,
): Array<{ start: number; end: number }> {
  return spans.get(tagId) ?? [];
}

suite('Code Painter Phase 3 rendering and edit tracking', () => {
  suiteSetup(async () => {
    await remove(configUri());
    await resetWorkspace();
  });

  suiteTeardown(async () => {
    await remove(configUri());
    await remove(fileUri(TARGET_FILE));
    await remove(fileUri(CRLF_FILE));
    await remove(fileUri(RENAME_SOURCE));
    await remove(fileUri(RENAME_TARGET));
    (await api()).projectStore.clear();
    await refresh();
  });

  setup(async () => {
    await resetWorkspace();
  });

  test('converts stored runs to per-tag offset ranges', async () => {
    const instance = await api();
    instance.activePerspectiveService.setActivePerspective(PERSPECTIVE_A);
    const document = await openDocument(TARGET_FILE);

    const spans = instance.renderController.computeSpans(document);
    assert.deepEqual(rangesFor(spans, TAG_A), [{ start: 0, end: 5 }]);
    assert.deepEqual(rangesFor(spans, TAG_B), [{ start: 17, end: 22 }]);
    assert.equal(spans.has(TAG_C), false);
  });

  test('handles CRLF offsets and trailing line breaks', async () => {
    const instance = await api();
    instance.activePerspectiveService.setActivePerspective(PERSPECTIVE_A);
    const document = await openDocument(CRLF_FILE);

    const spans = instance.renderController.computeSpans(document);
    assert.deepEqual(rangesFor(spans, TAG_A), [{ start: 5, end: 8 }]);
  });

  test('ignores stale out-of-bounds runs', async () => {
    const instance = await api();
    await write(configUri(), staleRunConfig());
    await refresh(true);
    instance.activePerspectiveService.setActivePerspective(PERSPECTIVE_A);

    const document = await openDocument(TARGET_FILE);
    const spans = instance.renderController.computeSpans(document);
    assert.equal(spans.size, 0);
  });

  test('switching perspectives changes the rendered tags', async () => {
    const instance = await api();
    const document = await openDocument(TARGET_FILE);

    instance.activePerspectiveService.setActivePerspective(PERSPECTIVE_A);
    assert.equal(instance.activeTagService.getActiveTagId(), TAG_A);
    let spans = instance.renderController.computeSpans(document);
    assert.deepEqual(rangesFor(spans, TAG_A), [{ start: 0, end: 5 }]);
    assert.equal(spans.has(TAG_C), false);

    instance.activePerspectiveService.setActivePerspective(PERSPECTIVE_B);
    assert.equal(instance.activeTagService.getActiveTagId(), TAG_C);
    spans = instance.renderController.computeSpans(document);
    assert.deepEqual(rangesFor(spans, TAG_C), [{ start: 6, end: 11 }]);
    assert.equal(spans.has(TAG_A), false);

    instance.activePerspectiveService.setActivePerspective(undefined);
    spans = instance.renderController.computeSpans(document);
    assert.equal(spans.size, 0);
    assert.equal(instance.activeTagService.getActiveTagId(), undefined);
  });

  test('tracks inserts and deletes, then flushes on save', async () => {
    const instance = await api();
    instance.activePerspectiveService.setActivePerspective(PERSPECTIVE_A);
    const document = await openDocument(TARGET_FILE);
    await vscode.window.showTextDocument(document);

    await applyInsert(document, 0, '// x\n');
    await waitFor(() => {
      const runs = instance.projectStore.getRuns(PERSPECTIVE_A, TARGET_FILE);
      const first = runs.find((run) => run.tagId === TAG_A);
      return first !== undefined &&
        first.start.line === 2 &&
        first.start.column === 1 &&
        first.end.line === 2 &&
        first.end.column === 5
        ? runs
        : null;
    }, 'insert to shift the first run');

    const afterInsert = instance.renderController.computeSpans(document);
    assert.deepEqual(rangesFor(afterInsert, TAG_A), [{ start: 5, end: 10 }]);
    assert.deepEqual(rangesFor(afterInsert, TAG_B), [{ start: 22, end: 27 }]);

    assert.equal(await document.save(), true);
    const saved = await waitForAsync(async () => {
      const config = await parsedConfig();
      const runs = runsFor(config, PERSPECTIVE_A, TARGET_FILE);
      return runs.some(
        (run) =>
          run.tag === TAG_A &&
          run.start.line === 2 &&
          run.start.column === 1 &&
          run.end.line === 2 &&
          run.end.column === 5,
      )
        ? runs
        : null;
    }, 'the insert to be written to YAML');

    assert.equal(saved.length, 2);

    await applyDelete(document, 0, 5);
    await waitFor(() => {
      const runs = instance.projectStore.getRuns(PERSPECTIVE_A, TARGET_FILE);
      const first = runs.find((run) => run.tagId === TAG_A);
      return first !== undefined &&
        first.start.line === 1 &&
        first.start.column === 1 &&
        first.end.line === 1 &&
        first.end.column === 5
        ? runs
        : null;
    }, 'delete to restore the first run');

    const afterDelete = instance.renderController.computeSpans(document);
    assert.deepEqual(rangesFor(afterDelete, TAG_A), [{ start: 0, end: 5 }]);
    assert.deepEqual(rangesFor(afterDelete, TAG_B), [{ start: 17, end: 22 }]);

    assert.equal(await document.save(), true);
    await waitForAsync(async () => {
      const config = await parsedConfig();
      const runs = runsFor(config, PERSPECTIVE_A, TARGET_FILE);
      return runs.some(
        (run) =>
          run.tag === TAG_A &&
          run.start.line === 1 &&
          run.start.column === 1 &&
          run.end.line === 1 &&
          run.end.column === 5,
      )
        ? runs
        : null;
    }, 'the delete to be written to YAML');
  });

  test('moves runs on rename and removes them on delete', async () => {
    const instance = await api();
    assert.deepEqual(
      instance.projectStore.getRuns(PERSPECTIVE_A, RENAME_SOURCE),
      [
        {
          tagId: TAG_A,
          start: { line: 1, column: 1 },
          end: { line: 1, column: 1 },
        },
      ],
    );

    instance.fileEventController.handleRename(
      fileUri(RENAME_SOURCE),
      fileUri(RENAME_TARGET),
    );
    assert.deepEqual(
      instance.projectStore.getRuns(PERSPECTIVE_A, RENAME_TARGET),
      [
        {
          tagId: TAG_A,
          start: { line: 1, column: 1 },
          end: { line: 1, column: 1 },
        },
      ],
    );
    assert.deepEqual(
      instance.projectStore.getRuns(PERSPECTIVE_A, RENAME_SOURCE),
      [],
    );
    assert.equal(instance.projectStore.isDirty(), true);

    assert.equal(await instance.saveCoordinator.saveProject(), true);
    await waitForAsync(async () => {
      const config = await parsedConfig();
      return runsFor(config, PERSPECTIVE_A, RENAME_TARGET).length > 0 &&
        runsFor(config, PERSPECTIVE_A, RENAME_SOURCE).length === 0
        ? true
        : null;
    }, 'the renamed key to be written to YAML');

    instance.fileEventController.handleDelete(fileUri(RENAME_TARGET));
    assert.deepEqual(
      instance.projectStore.getRuns(PERSPECTIVE_A, RENAME_TARGET),
      [],
    );

    assert.equal(await instance.saveCoordinator.saveProject(), true);
    await waitForAsync(async () => {
      const config = await parsedConfig();
      return runsFor(config, PERSPECTIVE_A, RENAME_TARGET).length === 0
        ? true
        : null;
    }, 'the deleted key to be removed from YAML');
  });
});

