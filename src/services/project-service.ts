import * as vscode from 'vscode';
import type { Project } from '../core/types';
import { createStarterProject } from '../model/starter';
import { CONFIG_FILE_NAME, MAX_RENDERED_RUNS_WARNING } from '../shared/constants';
import { ContextKeys } from '../shared/context-keys';
import type { Logger } from '../shared/logging';
import {
  isCaseInsensitivePlatform,
  isRelativePathEligible,
  relativePathWithinRoot,
} from './path-eligibility';
import type { ProjectStore } from './project-store';
import {
  configUriFor,
  YamlRepository,
} from './yaml-repository';

export type ProjectState =
  | { kind: 'no-folder' }
  | { kind: 'multi-root' }
  | {
      kind: 'no-config';
      root: vscode.Uri;
      nestedConfigs: vscode.Uri[];
    }
  | {
      kind: 'nested-config';
      root: vscode.Uri;
      nested: vscode.Uri[];
    }
  | {
      kind: 'invalid-config';
      root: vscode.Uri;
      config: vscode.Uri;
      message: string;
      line?: number;
    }
  | {
      kind: 'ready';
      root: vscode.Uri;
      config: vscode.Uri;
      project: Project;
      nestedConfigs: vscode.Uri[];
    };

/** Discovery, initialization, eligibility, and config watching. */
export class ProjectService implements vscode.Disposable {
  private state: ProjectState = { kind: 'no-folder' };
  private readonly changeEmitter =
    new vscode.EventEmitter<ProjectState>();
  private readonly disposables: vscode.Disposable[] = [];
  private readonly storeSubscription: { dispose(): void };
  private discoveryPromise: Promise<ProjectState> | undefined;
  private discoveryIsForced = false;
  private rootWatcher: vscode.FileSystemWatcher | undefined;
  private nestedWatcher: vscode.FileSystemWatcher | undefined;
  private watchedRoot: string | undefined;

  readonly onDidChange = this.changeEmitter.event;

  constructor(
    private readonly logger: Logger,
    private readonly repository: YamlRepository,
    private readonly store: ProjectStore,
  ) {
    this.storeSubscription = store.onDidChange(() => {
      void this.updateContextKeys();
      if (this.state.kind === 'ready') {
        const project = store.getProject();
        if (project !== null && project !== this.state.project) {
          this.state = { ...this.state, project };
          this.changeEmitter.fire(this.state);
        }
      }
    });

    this.disposables.push(
      vscode.workspace.onDidChangeWorkspaceFolders(() => {
        void this.discover();
      }),
      vscode.window.onDidChangeActiveTextEditor(() => {
        void this.updateContextKeys();
      }),
    );
  }

  getState(): ProjectState {
    return this.state;
  }

  discover(force = false): Promise<ProjectState> {
    if (this.discoveryPromise !== undefined) {
      if (force && !this.discoveryIsForced) {
        // Upgrade an in-flight non-forced discovery to a reload afterwards.
        return this.discoveryPromise.then(() => this.discover(true));
      }
      return this.discoveryPromise;
    }
    this.discoveryIsForced = force;
    this.discoveryPromise = this.discoverInternal(force).finally(() => {
      this.discoveryPromise = undefined;
      this.discoveryIsForced = false;
    });
    return this.discoveryPromise;
  }

  async initializeProject(): Promise<void> {
    const state = await this.discover();
    if (state.kind !== 'no-config') {
      const reason =
        state.kind === 'no-folder'
          ? 'Open a single folder first.'
          : state.kind === 'multi-root'
            ? 'Code Painter supports single-folder workspaces only.'
            : state.kind === 'nested-config'
              ? 'Open the subfolder that contains codepainter.yaml first.'
              : 'A codepainter.yaml already exists in the workspace root.';
      void vscode.window.showErrorMessage(
        `Code Painter: cannot initialize the project. ${reason}`,
      );
      return;
    }

    if (await this.repository.exists(state.root)) {
      void vscode.window.showErrorMessage(
        'Code Painter: codepainter.yaml already exists and will not be overwritten.',
      );
      await this.discover();
      return;
    }

    const project = createStarterProject();
    try {
      await this.repository.write(state.root, project);
    } catch (error) {
      this.logger.error(`Initialization failed: ${String(error)}`);
      void vscode.window.showErrorMessage(
        `Code Painter: could not create codepainter.yaml: ${String(error)}`,
      );
      return;
    }

    this.store.setProject(project, false);
    await this.discover();
    void vscode.window.showInformationMessage(
      'Code Painter project initialized.',
    );
  }

  async openConfig(): Promise<void> {
    const state = this.state;
    if (state.kind !== 'ready' && state.kind !== 'invalid-config') {
      void vscode.window.showWarningMessage(
        'Code Painter: there is no codepainter.yaml to open.',
      );
      return;
    }

    try {
      const document = await vscode.workspace.openTextDocument(state.config);
      await vscode.window.showTextDocument(document);
    } catch (error) {
      this.logger.error(`Could not open codepainter.yaml: ${String(error)}`);
      void vscode.window.showErrorMessage(
        `Code Painter: could not open codepainter.yaml: ${String(error)}`,
      );
    }
  }

  async openSubfolder(target: string | vscode.Uri): Promise<void> {
    const state = this.state;
    if (state.kind !== 'nested-config' && state.kind !== 'ready') {
      void vscode.window.showWarningMessage(
        'Code Painter: no nested codepainter.yaml is available to open.',
      );
      return;
    }

    const nested =
      state.kind === 'nested-config' ? state.nested : state.nestedConfigs;
    let uri: vscode.Uri | undefined;
    if (typeof target === 'string') {
      uri = nested.find(
        (candidate) =>
          candidate.fsPath === target ||
          candidate.path === target ||
          this.relativePath(candidate) === target,
      );
      if (uri === undefined && target.length > 0) {
        uri = vscode.Uri.joinPath(state.root, target);
      }
    } else {
      uri = target;
    }

    if (uri === undefined) {
      void vscode.window.showWarningMessage(
        'Code Painter: could not resolve the subfolder to open.',
      );
      return;
    }

    // The palette may hand us the nested config file rather than its folder.
    if (uri.path.endsWith(`/${CONFIG_FILE_NAME}`)) {
      uri = vscode.Uri.joinPath(uri, '..');
    }

    await vscode.commands.executeCommand('vscode.openFolder', uri, {
      forceNewWindow: false,
    });
  }

  /** Reload from disk, replacing any unsaved in-memory state. */
  private async reloadFromDisk(): Promise<void> {
    await this.discover(true);
  }

  isEligibleDocument(document: vscode.TextDocument): boolean {
    return this.isEligibleUri(document.uri);
  }

  isEligibleUri(uri: vscode.Uri): boolean {
    const state = this.state;
    const project = this.store.getProject();
    if (state.kind !== 'ready' || project === null) {
      return false;
    }
    if (
      uri.scheme !== state.root.scheme ||
      uri.authority !== state.root.authority
    ) {
      return false;
    }
    const relative = relativePathWithinRoot(
      state.root.path,
      uri.path,
      isCaseInsensitivePlatform(),
    );
    if (relative === null) {
      return false;
    }
    return isRelativePathEligible(
      relative,
      project.fileExtensions,
      CONFIG_FILE_NAME,
    );
  }

  /** Relative POSIX path for an in-root URI, or null. */
  relativePath(uri: vscode.Uri): string | null {
    const state = this.state;
    if (
      state.kind !== 'ready' &&
      state.kind !== 'no-config' &&
      state.kind !== 'nested-config' &&
      state.kind !== 'invalid-config'
    ) {
      return null;
    }
    if (
      uri.scheme !== state.root.scheme ||
      uri.authority !== state.root.authority
    ) {
      return null;
    }
    return relativePathWithinRoot(
      state.root.path,
      uri.path,
      isCaseInsensitivePlatform(),
    );
  }

  private rootOf(state: ProjectState): vscode.Uri | null {
    switch (state.kind) {
      case 'no-config':
      case 'nested-config':
      case 'invalid-config':
      case 'ready':
        return state.root;
      default:
        return null;
    }
  }

  async enumerateEligibleFiles(
    token?: vscode.CancellationToken,
  ): Promise<vscode.Uri[]> {
    const state = this.state;
    if (state.kind !== 'ready') {
      return [];
    }

    const found = await vscode.workspace.findFiles(
      new vscode.RelativePattern(state.root, '**/*'),
      '**/{node_modules,.git}/**',
      undefined,
      token,
    );
    return found.filter((uri) => this.isEligibleUri(uri));
  }

  dispose(): void {
    this.storeSubscription.dispose();
    this.rootWatcher?.dispose();
    this.nestedWatcher?.dispose();
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.changeEmitter.dispose();
  }

  private async discoverInternal(force: boolean): Promise<ProjectState> {
    const folders = vscode.workspace.workspaceFolders;
    if (folders === undefined || folders.length === 0) {
      this.disposeWatchers();
      this.store.clear();
      return this.setState({ kind: 'no-folder' });
    }

    if (folders.length > 1) {
      this.disposeWatchers();
      this.store.clear();
      return this.setState({ kind: 'multi-root' });
    }

    const root = folders[0]!.uri;
    const previousRoot = this.rootOf(this.state);
    this.setupWatchers(root);
    const config = configUriFor(root);
    const nestedConfigs = await this.findNestedConfigs(root, config);

    const existing = this.store.getProject();
    const sameRoot =
      previousRoot !== null && previousRoot.toString() === root.toString();
    const keepDirty =
      !force && sameRoot && this.store.isDirty() && existing !== null;

    if (await this.repository.exists(root)) {
      if (keepDirty) {
        // Discovery must never discard unsaved data; an explicit reload does.
        this.logger.info(
          'Keeping the in-memory project because unsaved changes exist.',
        );
        return this.setState({
          kind: 'ready',
          root,
          config,
          project: existing,
          nestedConfigs,
        });
      }

      try {
        const loaded = await this.repository.load(root);
        this.logger.info(
          `Loaded codepainter.yaml with ${loaded.project.perspectives.length} perspective(s).`,
        );
        const totalRuns = loaded.project.perspectives.reduce(
          (sum, perspective) =>
            sum +
            [...perspective.files.values()].reduce(
              (count, runs) => count + runs.length,
              0,
            ),
          0,
        );
        if (totalRuns > MAX_RENDERED_RUNS_WARNING) {
          this.logger.warn(
            `Project contains ${totalRuns} painted runs; rendering and navigation may be slow.`,
          );
        }
        this.store.setProject(loaded.project, loaded.changed);
        return this.setState({
          kind: 'ready',
          root,
          config,
          project: loaded.project,
          nestedConfigs,
        });
      } catch (error) {
        this.store.clear();
        const described = YamlRepository.describeError(error);
        this.logger.error(
          `Failed to load codepainter.yaml: ${described.message}`,
        );
        return this.setState({
          kind: 'invalid-config',
          root,
          config,
          message: described.message,
          line: described.line,
        });
      }
    }

    if (keepDirty) {
      this.logger.warn(
        'codepainter.yaml disappeared while unsaved changes exist; keeping the in-memory project.',
      );
      void vscode.window.showWarningMessage(
        'Code Painter: codepainter.yaml was removed on disk. Unsaved painted data is kept in memory; save to recreate the file.',
      );
      return this.setState({
        kind: 'ready',
        root,
        config,
        project: existing,
        nestedConfigs,
      });
    }

    this.repository.forget(root);
    this.store.clear();
    if (nestedConfigs.length > 0) {
      return this.setState({
        kind: 'nested-config',
        root,
        nested: nestedConfigs,
      });
    }

    return this.setState({
      kind: 'no-config',
      root,
      nestedConfigs: [],
    });
  }

  private setState(state: ProjectState): ProjectState {
    this.state = state;
    void this.updateContextKeys();
    this.changeEmitter.fire(state);
    return state;
  }

  private async updateContextKeys(): Promise<void> {
    try {
      await Promise.all([
        vscode.commands.executeCommand(
          'setContext',
          ContextKeys.projectState,
          this.state.kind,
        ),
        vscode.commands.executeCommand(
          'setContext',
          ContextKeys.hasUnsavedData,
          this.store.isDirty(),
        ),
        vscode.commands.executeCommand(
          'setContext',
          ContextKeys.eligibleFile,
          this.activeEditorEligible(),
        ),
      ]);
    } catch {
      // The host may be shutting down.
    }
  }

  private activeEditorEligible(): boolean {
    const editor = vscode.window.activeTextEditor;
    return editor !== undefined && this.isEligibleDocument(editor.document);
  }

  private async findNestedConfigs(
    root: vscode.Uri,
    config: vscode.Uri,
  ): Promise<vscode.Uri[]> {
    try {
      const found = await vscode.workspace.findFiles(
        new vscode.RelativePattern(root, '**/codepainter.yaml'),
        '**/{node_modules,.git}/**',
      );
      return found.filter(
        (candidate) => candidate.toString() !== config.toString(),
      );
    } catch (error) {
      this.logger.warn(
        `Could not scan for nested codepainter.yaml files: ${String(error)}`,
      );
      return [];
    }
  }

  private setupWatchers(root: vscode.Uri): void {
    const rootKey = root.toString();
    if (this.rootWatcher !== undefined && this.watchedRoot === rootKey) {
      return;
    }
    this.disposeWatchers();
    this.watchedRoot = rootKey;

    this.rootWatcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(root, CONFIG_FILE_NAME),
    );
    const onRootEvent = (): void => {
      void this.handleConfigEvent();
    };
    this.rootWatcher.onDidCreate(onRootEvent);
    this.rootWatcher.onDidChange(onRootEvent);
    this.rootWatcher.onDidDelete(onRootEvent);

    this.nestedWatcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(root, '**/codepainter.yaml'),
    );
    const onNestedEvent = (): void => {
      void this.discover();
    };
    this.nestedWatcher.onDidCreate(onNestedEvent);
    this.nestedWatcher.onDidDelete(onNestedEvent);
  }

  private async handleConfigEvent(): Promise<void> {
    const root = this.rootOf(this.state);
    if (root === null) {
      await this.discover(true);
      return;
    }

    const current = await this.repository.readText(root);
    const last = this.repository.getLastReadText(root);
    if (current === last) {
      // The watcher also fires for our own writes; ignore those.
      return;
    }
    if (current === null && last === undefined) {
      return;
    }

    if (this.store.isDirty() && this.state.kind === 'ready') {
      this.logger.warn(
        'codepainter.yaml changed on disk; reloading and discarding unsaved changes.',
      );
      void vscode.window.showWarningMessage(
        'Code Painter: codepainter.yaml changed on disk. Reloaded from disk; unsaved painted data was discarded.',
      );
    } else {
      this.logger.info('codepainter.yaml changed on disk; reloading.');
    }

    await this.reloadFromDisk();
  }

  private disposeWatchers(): void {
    this.rootWatcher?.dispose();
    this.nestedWatcher?.dispose();
    this.rootWatcher = undefined;
    this.nestedWatcher = undefined;
    this.watchedRoot = undefined;
  }
}
