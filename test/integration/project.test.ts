import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { parse } from 'yaml';
import { writeWorkspaceFile } from './helpers';

const EXTENSION_ID = 'codepainter.codepainter';
const CONFIG_FILE = 'codepainter.yaml';

interface ProjectStateLike {
  kind: string;
  root?: vscode.Uri;
  config?: vscode.Uri;
  nested?: vscode.Uri[];
  nestedConfigs?: vscode.Uri[];
  message?: string;
  line?: number;
  project?: {
    perspectives: Array<{
      id: string;
      name: string;
      tags: Array<{ id: string; meaning: string; color: string }>;
    }>;
  };
}

interface ApiLike {
  projectService: {
    getState(): ProjectStateLike;
    discover(): Promise<ProjectStateLike>;
    isEligibleUri(uri: vscode.Uri): boolean;
  };
  projectStore: {
    isDirty(): boolean;
    getProject(): unknown;
    clear(): void;
    getRuns(perspectiveId: string, path: string): unknown[];
    setFileExtensions(extensions: string[]): boolean;
    pruneFiles(paths: Set<string>, caseInsensitive?: boolean): number;
    setRuns(
      perspectiveId: string,
      path: string,
      runs: unknown[],
      source: string,
    ): boolean;
  };
  projectTrimController: {
    findMissingFiles(): Promise<string[]>;
  };
  perspectiveController: {
    buildState(): { fileExtensions: string[] };
  };
  yamlRepository: {
    load(root: vscode.Uri): Promise<{ project: unknown; changed: boolean }>;
    exists(root: vscode.Uri): Promise<boolean>;
  };
  saveCoordinator: {
    saveProject(): Promise<boolean>;
  };
  serializeProject(project: unknown): string;
}

function rootUri(): vscode.Uri {
  const folders = vscode.workspace.workspaceFolders;
  assert.ok(folders && folders.length === 1, 'expected a single workspace folder');
  return folders[0]!.uri;
}

function configUri(): vscode.Uri {
  return vscode.Uri.joinPath(rootUri(), CONFIG_FILE);
}

function nestedConfigUri(): vscode.Uri {
  return vscode.Uri.joinPath(rootUri(), 'nested', CONFIG_FILE);
}

function decode(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes);
}

async function api(): Promise<ApiLike> {
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  assert.ok(extension, 'extension should be discoverable');
  await extension.activate();
  return extension.exports as ApiLike;
}

async function refresh(): Promise<ProjectStateLike> {
  return (await api()).projectService.discover();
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
  return decode(await vscode.workspace.fs.readFile(uri));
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

const EMPTY_CONFIG = `version: 1
file-extensions: []
perspectives: []
`;

const TAG_ID = '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b';
const PERSPECTIVE_ID = '0f0a6f0e-6a2b-4c4e-9a2e-6a2b4c4e9a2e';

function validConfig(): string {
  return `version: 1
file-extensions:
  - ts
perspectives:
  - id: ${PERSPECTIVE_ID}
    name: Review
    tags:
      - id: ${TAG_ID}
        meaning: Reviewed
        color: "#5CB85C80"
    allowed-tag-overlaps: []
    files: {}
`;
}

const TRIM_KEEP_FILE = 'trim-keep.ts';
const TRIM_MISSING_FILE = 'trim-gone.ts';

function trimConfig(): string {
  const runEntry = `        runs:
          - tag: ${TAG_ID}
            start: { line: 1, column: 1 }
            end: { line: 1, column: 3 }`;
  return `version: 1
file-extensions:
  - ts
perspectives:
  - id: ${PERSPECTIVE_ID}
    name: Review
    tags:
      - id: ${TAG_ID}
        meaning: Reviewed
        color: "#5CB85C80"
    allowed-tag-overlaps: []
    files:
      ${TRIM_KEEP_FILE}:
${runEntry}
      ${TRIM_MISSING_FILE}:
${runEntry}
`;
}

function configWithPersistedNone(): string {
  return `version: 1
file-extensions:
  - ts
perspectives:
  - id: ${PERSPECTIVE_ID}
    name: Review
    tags:
      - id: none
        meaning: No Tag
        color: "#00000000"
      - id: ${TAG_ID}
        meaning: Reviewed
        color: "#5CB85C80"
    allowed-tag-overlaps: []
    files: {}
`;
}

function configWithDuplicateTags(): string {
  return `version: 1
file-extensions:
  - ts
perspectives:
  - id: ${PERSPECTIVE_ID}
    name: Review
    tags:
      - id: ${TAG_ID}
        meaning: Reviewed
        color: "#5CB85C80"
      - id: ${TAG_ID}
        meaning: Other
        color: "#D9534F80"
    allowed-tag-overlaps: []
    files: {}
`;
}

suite('Code Painter Phase 2 project lifecycle', () => {
  suiteSetup(async () => {
    await remove(configUri());
    await remove(vscode.Uri.joinPath(rootUri(), 'nested'));
    await refresh();
  });

  suiteTeardown(async () => {
    await remove(configUri());
    await remove(vscode.Uri.joinPath(rootUri(), 'nested'));
    await refresh();
  });

  test('reports no-config when the root file is missing', async () => {
    await remove(configUri());
    const state = await refresh();
    assert.equal(state.kind, 'no-config');
  });

  test('initializes a usable starter config', async () => {
    await remove(configUri());
    await refresh();

    await vscode.commands.executeCommand('codepainter.initialize');

    const state = (await api()).projectService.getState();
    assert.equal(state.kind, 'ready');
    assert.ok(await (await api()).yamlRepository.exists(rootUri()));

    const parsed = parse(await read(configUri())) as {
      version: number;
      'file-extensions': string[];
      perspectives: unknown[];
    };
    assert.equal(parsed.version, 1);
    assert.deepEqual(parsed['file-extensions'], [
      'txt',
      'md',
      'js',
      'jsx',
      'ts',
      'tsx',
      'cs',
      'c',
      'cpp',
      'h',
      'hpp',
    ]);
    assert.deepEqual(parsed.perspectives, []);
  });

  test('round-trips the initialized project deterministically', async () => {
    const instance = await api();
    const loaded = await instance.yamlRepository.load(rootUri());
    const before = await read(configUri());
    assert.equal(instance.serializeProject(loaded.project), before);
  });

  test('refuses to overwrite an existing config', async () => {
    const before = await read(configUri());
    await vscode.commands.executeCommand('codepainter.initialize');
    assert.equal(await read(configUri()), before);
  });

  test('reports invalid-config for a newer version', async () => {
    await write(
      configUri(),
      'version: 2\nfile-extensions: []\nperspectives: []\n',
    );
    const state = await refresh();
    assert.equal(state.kind, 'invalid-config');
    assert.match(state.message ?? '', /newer version/);
  });

  test('reports nested-config and lists the nested file', async () => {
    await remove(configUri());
    await vscode.workspace.fs.createDirectory(
      vscode.Uri.joinPath(rootUri(), 'nested'),
    );
    await write(nestedConfigUri(), EMPTY_CONFIG);

    const state = await refresh();
    assert.equal(state.kind, 'nested-config');
    assert.equal(state.nested?.length, 1);
    assert.equal(state.nested?.[0]?.toString(), nestedConfigUri().toString());

    await remove(vscode.Uri.joinPath(rootUri(), 'nested'));
  });

  test('stays ready when a nested config also exists', async () => {
    (await api()).projectStore.clear();
    await write(configUri(), validConfig());
    await vscode.workspace.fs.createDirectory(
      vscode.Uri.joinPath(rootUri(), 'nested'),
    );
    await write(nestedConfigUri(), EMPTY_CONFIG);

    const state = await refresh();
    assert.equal(state.kind, 'ready');
    assert.equal(state.nestedConfigs?.length, 1);

    await remove(vscode.Uri.joinPath(rootUri(), 'nested'));
  });

  test('injects the reserved none tag in memory without dirtying the project', async () => {
    (await api()).projectStore.clear();
    await write(configUri(), validConfig());
    const state = await refresh();
    assert.equal(state.kind, 'ready');
    assert.equal(state.project?.perspectives[0]?.tags[0]?.id, 'none');
    assert.equal((await api()).projectStore.isDirty(), false);
  });

  test('strips a persisted none tag on save and clears dirty state', async () => {
    (await api()).projectStore.clear();
    await write(configUri(), configWithPersistedNone());
    await refresh();
    assert.equal((await api()).projectStore.isDirty(), true);

    await vscode.commands.executeCommand('codepainter.save');

    assert.equal((await api()).projectStore.isDirty(), false);
    const parsed = parse(await read(configUri())) as {
      perspectives: Array<{
        tags: Array<{ id: string; meaning: string }>;
      }>;
    };
    assert.deepEqual(
      parsed.perspectives[0]!.tags.map((tag) => tag.meaning),
      ['Reviewed'],
    );
    assert.equal(
      parsed.perspectives[0]!.tags.some((tag) => tag.id === 'none'),
      false,
    );
  });

  test('reloads automatically when the config changes on disk', async () => {
    const instance = await api();
    instance.projectStore.clear();
    await write(configUri(), validConfig());
    await refresh();

    await write(
      configUri(),
      validConfig().replace('name: Review', 'name: Renamed'),
    );

    await waitFor(
      () => {
        const current = instance.projectService.getState();
        return current.kind === 'ready' &&
          current.project?.perspectives[0]?.name === 'Renamed'
          ? current
          : null;
      },
      'automatic reload after an external edit',
    );
    assert.equal(instance.projectStore.isDirty(), false);
  });

  test('reloads automatically and discards unsaved data on an external edit', async () => {
    const instance = await api();
    instance.projectStore.clear();
    await write(configUri(), validConfig());
    const state = await refresh();
    assert.equal(state.kind, 'ready');

    const perspective = state.project!.perspectives[0]!;
    instance.projectStore.setRuns(
      perspective.id,
      'src/a.ts',
      [
        {
          tagId: perspective.tags[1]!.id,
          start: { line: 1, column: 1 },
          end: { line: 1, column: 2 },
        },
      ],
      'paint',
    );
    assert.equal(instance.projectStore.isDirty(), true);

    await write(
      configUri(),
      validConfig().replace('name: Review', 'name: Renamed'),
    );
    await waitFor(
      () => {
        const current = instance.projectService.getState();
        return current.kind === 'ready' &&
          current.project?.perspectives[0]?.name === 'Renamed'
          ? current
          : null;
      },
      'automatic reload with unsaved data',
    );
    assert.equal(instance.projectStore.isDirty(), false);
  });

  test('reloads automatically when the config is deleted on disk', async () => {
    const instance = await api();
    instance.projectStore.clear();
    await write(configUri(), validConfig());
    const state = await refresh();
    assert.equal(state.kind, 'ready');

    const perspective = state.project!.perspectives[0]!;
    instance.projectStore.setRuns(
      perspective.id,
      'src/b.ts',
      [
        {
          tagId: perspective.tags[1]!.id,
          start: { line: 1, column: 1 },
          end: { line: 1, column: 2 },
        },
      ],
      'paint',
    );
    assert.equal(instance.projectStore.isDirty(), true);

    await remove(vscode.Uri.joinPath(rootUri(), 'nested'));
    await remove(configUri());
    await waitFor(
      () => {
        const current = instance.projectService.getState();
        return current.kind === 'no-config' ? current : null;
      },
      'automatic reload after a delete',
    );
    assert.equal(instance.projectStore.isDirty(), false);
  });

  test('reloads automatically into invalid-config after an external edit', async () => {
    const instance = await api();
    instance.projectStore.clear();
    await write(configUri(), validConfig());
    await refresh();

    await write(
      configUri(),
      'version: 2\nfile-extensions: []\nperspectives: []\n',
    );

    await waitFor(
      () => {
        const current = instance.projectService.getState();
        return current.kind === 'invalid-config' ? current : null;
      },
      'automatic reload into invalid-config',
    );
    assert.equal(instance.projectStore.isDirty(), false);
  });

  test('blocks saving while codepainter.yaml is open and dirty', async () => {
    const instance = await api();
    instance.projectStore.clear();
    await write(configUri(), validConfig());
    const state = await refresh();
    assert.equal(state.kind, 'ready');

    const perspective = state.project!.perspectives[0]!;
    instance.projectStore.setRuns(
      perspective.id,
      'src/dirty-save.ts',
      [
        {
          tagId: perspective.tags[1]!.id,
          start: { line: 1, column: 1 },
          end: { line: 1, column: 2 },
        },
      ],
      'paint',
    );
    assert.equal(instance.projectStore.isDirty(), true);

    const document = await vscode.workspace.openTextDocument(configUri());
    const edit = new vscode.WorkspaceEdit();
    edit.insert(configUri(), new vscode.Position(0, 0), '# unsaved\n');
    assert.equal(await vscode.workspace.applyEdit(edit), true);

    try {
      assert.equal(await instance.saveCoordinator.saveProject(), false);
      assert.equal(instance.projectStore.isDirty(), true);
      assert.equal(document.isDirty, true);
    } finally {
      await write(configUri(), validConfig());
    }

    assert.equal(document.isDirty, false);
  });

  test('rejects duplicate tag ids with a clear message', async () => {
    (await api()).projectStore.clear();
    await write(configUri(), configWithDuplicateTags());
    const state = await refresh();
    assert.equal(state.kind, 'invalid-config');
    assert.match(state.message ?? '', /duplicate tag id/i);
  });

  test('updates allowed file extensions and persists them', async () => {
    const instance = await api();
    instance.projectStore.clear();
    await write(configUri(), validConfig());
    const state = await refresh();
    assert.equal(state.kind, 'ready');

    assert.deepEqual(
      instance.perspectiveController.buildState().fileExtensions,
      ['ts'],
    );

    const pythonFile = vscode.Uri.joinPath(rootUri(), 'sample.py');
    assert.equal(instance.projectService.isEligibleUri(pythonFile), false);

    assert.equal(
      instance.projectStore.setFileExtensions(['ts', 'py']),
      true,
    );
    assert.equal(instance.projectStore.isDirty(), true);
    assert.deepEqual(
      instance.perspectiveController.buildState().fileExtensions,
      ['ts', 'py'],
    );
    assert.equal(instance.projectService.isEligibleUri(pythonFile), true);

    assert.equal(await instance.saveCoordinator.saveProject(), true);
    const parsed = parse(await read(configUri())) as {
      'file-extensions': string[];
    };
    assert.deepEqual(parsed['file-extensions'], ['ts', 'py']);
    assert.equal(instance.projectStore.isDirty(), false);
  });

  test('removing an extension keeps its stored runs', async () => {
    const instance = await api();
    instance.projectStore.clear();
    await write(configUri(), validConfig());
    await refresh();

    instance.projectStore.setRuns(
      PERSPECTIVE_ID,
      'sample.py',
      [
        {
          tagId: TAG_ID,
          start: { line: 1, column: 1 },
          end: { line: 1, column: 3 },
        },
      ],
      'paint',
    );
    instance.projectStore.setFileExtensions(['ts', 'py']);
    instance.projectStore.setFileExtensions(['ts']);

    const pythonFile = vscode.Uri.joinPath(rootUri(), 'sample.py');
    assert.equal(instance.projectService.isEligibleUri(pythonFile), false);
    assert.equal(
      instance.projectStore.getRuns(PERSPECTIVE_ID, 'sample.py').length,
      1,
    );
  });

  test('finds and trims stored files that no longer exist', async () => {
    const instance = await api();
    instance.projectStore.clear();
    await write(configUri(), trimConfig());
    await write(
      vscode.Uri.joinPath(rootUri(), TRIM_KEEP_FILE),
      'keep\n',
    );
    const state = await refresh();
    assert.equal(state.kind, 'ready');

    const missing = await instance.projectTrimController.findMissingFiles();
    assert.deepEqual(missing, [TRIM_MISSING_FILE]);

    assert.equal(instance.projectStore.pruneFiles(new Set(missing)), 1);
    assert.equal(await instance.saveCoordinator.saveProject(), true);

    const parsed = parse(await read(configUri())) as {
      perspectives: Array<{ files: Record<string, unknown> }>;
    };
    assert.deepEqual(
      Object.keys(parsed.perspectives[0]?.files ?? {}),
      [TRIM_KEEP_FILE],
    );

    await remove(vscode.Uri.joinPath(rootUri(), TRIM_KEEP_FILE));
  });
});
