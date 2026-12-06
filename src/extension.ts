import * as vscode from 'vscode';
import { DecorationRenderer } from './adapters/vscode/decoration-renderer';
import { DocumentRegistry } from './adapters/vscode/document-registry';
import { EditorLockService } from './adapters/vscode/editor-lock-service';
import { tagIconUri } from './adapters/vscode/tree-icons';
import { EditTrackingController } from './controllers/edit-tracking-controller';
import { FileEventController } from './controllers/file-event-controller';
import { PaintController } from './controllers/paint-controller';
import { PaintModeController } from './controllers/paint-mode-controller';
import { PaletteController } from './controllers/palette-controller';
import { PerspectiveController } from './controllers/perspective-controller';
import { PreviewController } from './controllers/preview-controller';
import { RenderController } from './controllers/render-controller';
import { StatusBarController } from './controllers/status-bar-controller';
import { UndoController } from './controllers/undo-controller';
import { NONE_TAG, type Project } from './core/types';
import { serializeProject } from './model/serialize';
import { ActivePerspectiveService } from './services/active-perspective-service';
import { ActiveTagService } from './services/active-tag-service';
import { isCaseInsensitivePlatform } from './services/path-eligibility';
import { ProjectService } from './services/project-service';
import { ProjectStore } from './services/project-store';
import { SaveCoordinator } from './services/save-coordinator';
import { YamlRepository } from './services/yaml-repository';
import { Commands } from './shared/commands';
import { ContextKeys } from './shared/context-keys';
import { EXTENSION_ID, OUTPUT_CHANNEL_NAME } from './shared/constants';
import { Logger } from './shared/logging';
import { findRuns } from './ui/find-runs-quick-pick';
import { PaletteView } from './ui/palette-view';
import { PerspectiveEditorPanel } from './ui/perspective-editor-panel';
import { revealStoredRange } from './ui/reveal-run';
import { RunsTree } from './ui/runs-tree';
import { YamlLinkProvider } from './ui/yaml-link-provider';

/** Commands whose behavior arrives in later phases. */
const PLACEHOLDER_COMMANDS: ReadonlyArray<readonly [string, string]> = [
  [Commands.tagUntaggedText, 'Tag untagged text'],
  [Commands.undoBulkTag, 'Undo Last Bulk Tag'],
];

const BOOLEAN_CONTEXT_KEYS = [
  ContextKeys.perspectiveActive,
  ContextKeys.paintMode,
  ContextKeys.eligibleFile,
  ContextKeys.hasSelection,
  ContextKeys.hasUnsavedData,
  ContextKeys.canUndoPaint,
  ContextKeys.canRedoPaint,
  ContextKeys.canUndoBulkTag,
] as const;

export interface CodePainterApi {
  projectService: ProjectService;
  projectStore: ProjectStore;
  yamlRepository: YamlRepository;
  saveCoordinator: SaveCoordinator;
  activePerspectiveService: ActivePerspectiveService;
  activeTagService: ActiveTagService;
  documentRegistry: DocumentRegistry;
  renderController: RenderController;
  editTrackingController: EditTrackingController;
  fileEventController: FileEventController;
  statusBarController: StatusBarController;
  editorLockService: EditorLockService;
  undoController: UndoController;
  previewController: PreviewController;
  paintController: PaintController;
  paintModeController: PaintModeController;
  paletteController: PaletteController;
  paletteView: PaletteView;
  perspectiveEditorPanel: PerspectiveEditorPanel;
  perspectiveController: PerspectiveController;
  runsTree: RunsTree;
  yamlLinkProvider: YamlLinkProvider;
  serializeProject(project: Project): string;
}

async function applyInitialContextKeys(): Promise<void> {
  await Promise.all([
    vscode.commands.executeCommand('setContext', ContextKeys.projectState, 'no-config'),
    ...BOOLEAN_CONTEXT_KEYS.map((key) =>
      vscode.commands.executeCommand('setContext', key, false),
    ),
  ]);
}

function isUriLike(value: unknown): value is vscode.Uri {
  return (
    typeof value === 'object' &&
    value !== null &&
    'scheme' in value &&
    'path' in value
  );
}

let activeSaveCoordinator: SaveCoordinator | undefined;
let activeEditorLock: EditorLockService | undefined;

async function flushWithTimeout(
  coordinator: SaveCoordinator,
  timeoutMs: number,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      coordinator.flush(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export async function activate(
  context: vscode.ExtensionContext,
): Promise<CodePainterApi> {
  const logger = new Logger(OUTPUT_CHANNEL_NAME);
  const projectStore = new ProjectStore();
  const yamlRepository = new YamlRepository(logger);
  const projectService = new ProjectService(
    logger,
    yamlRepository,
    projectStore,
  );
  const saveCoordinator = new SaveCoordinator(
    projectService,
    yamlRepository,
    projectStore,
    logger,
  );
  const activePerspectiveService = new ActivePerspectiveService(
    context.workspaceState,
    projectStore,
  );
  const activeTagService = new ActiveTagService(
    context.workspaceState,
    projectStore,
    activePerspectiveService,
  );
  const documentRegistry = new DocumentRegistry(
    logger,
    isCaseInsensitivePlatform(),
  );
  const decorationRenderer = new DecorationRenderer();
  const renderController = new RenderController(
    projectService,
    projectStore,
    documentRegistry,
    activePerspectiveService,
    decorationRenderer,
    logger,
  );
  const editTrackingController = new EditTrackingController(
    projectService,
    projectStore,
    documentRegistry,
    saveCoordinator,
    logger,
  );
  const fileEventController = new FileEventController(
    projectService,
    projectStore,
    logger,
  );
  const statusBarController = new StatusBarController(
    projectService,
    projectStore,
    activePerspectiveService,
    activeTagService,
  );
  const paletteView = new PaletteView(context.extensionUri);
  const editorLockService = new EditorLockService(logger);
  const undoController = new UndoController(
    projectService,
    projectStore,
    activePerspectiveService,
  );
  let paintModeController: PaintModeController | undefined;
  const previewController = new PreviewController(
    projectService,
    projectStore,
    documentRegistry,
    activePerspectiveService,
    activeTagService,
    decorationRenderer,
    renderController,
    () => paintModeController?.isActive() ?? false,
    logger,
  );
  const paintController = new PaintController(
    projectService,
    projectStore,
    documentRegistry,
    activePerspectiveService,
    activeTagService,
    undoController,
    previewController,
    logger,
    () => paintModeController?.isActive() ?? false,
  );
  paintModeController = new PaintModeController(
    projectService,
    activePerspectiveService,
    paletteView,
    editorLockService,
    previewController,
    logger,
  );
  const paletteController = new PaletteController(
    paletteView,
    projectService,
    projectStore,
    activePerspectiveService,
    activeTagService,
    paintModeController,
    paintController,
    undoController,
    saveCoordinator,
    logger,
  );
  const perspectiveEditorPanel = new PerspectiveEditorPanel(
    context.extensionUri,
  );
  const perspectiveController = new PerspectiveController(
    perspectiveEditorPanel,
    projectService,
    projectStore,
    activePerspectiveService,
    saveCoordinator,
    logger,
  );
  const runsTree = new RunsTree(
    projectService,
    projectStore,
    activePerspectiveService,
    logger,
  );
  const yamlLinkProvider = new YamlLinkProvider(projectService);

  context.subscriptions.push(
    logger,
    projectService,
    activePerspectiveService,
    activeTagService,
    documentRegistry,
    renderController,
    editTrackingController,
    fileEventController,
    statusBarController,
    paletteView,
    editorLockService,
    undoController,
    previewController,
    paintModeController,
    paletteController,
    perspectiveEditorPanel,
    perspectiveController,
    runsTree,
    yamlLinkProvider,
  );
  activeSaveCoordinator = saveCoordinator;
  activeEditorLock = editorLockService;
  logger.info(`Activating ${EXTENSION_ID}.`);

  const updatePerspectiveContext = (): void => {
    void vscode.commands.executeCommand(
      'setContext',
      ContextKeys.perspectiveActive,
      activePerspectiveService.getActivePerspective() !== undefined,
    );
  };
  context.subscriptions.push(
    activePerspectiveService.onDidChange(updatePerspectiveContext),
    projectStore.onDidChange(updatePerspectiveContext),
    projectService.onDidChange(updatePerspectiveContext),
  );

  const updateSelectionContext = (): void => {
    const editor = vscode.window.activeTextEditor;
    const hasSelection =
      editor?.selections.some((selection) => !selection.isEmpty) ?? false;
    void vscode.commands.executeCommand(
      'setContext',
      ContextKeys.hasSelection,
      hasSelection,
    );
  };
  context.subscriptions.push(
    vscode.window.onDidChangeTextEditorSelection(updateSelectionContext),
    vscode.window.onDidChangeActiveTextEditor(updateSelectionContext),
  );

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      PaletteView.viewType,
      paletteView,
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
  );

  const runsView = vscode.window.createTreeView(RunsTree.viewType, {
    treeDataProvider: runsTree,
    showCollapseAll: true,
  });
  runsTree.attachView(runsView);
  context.subscriptions.push(runsView);

  context.subscriptions.push(
    vscode.languages.registerDocumentLinkProvider(
      { pattern: '**/codepainter.yaml' },
      yamlLinkProvider,
    ),
  );

  for (const [id, label] of PLACEHOLDER_COMMANDS) {
    context.subscriptions.push(
      vscode.commands.registerCommand(id, () => {
        void vscode.window.showInformationMessage(
          `Code Painter: ${label} is not implemented yet.`,
        );
      }),
    );
  }

  context.subscriptions.push(
    vscode.commands.registerCommand(Commands.initialize, async () => {
      await projectService.initializeProject();
    }),
    vscode.commands.registerCommand(Commands.openConfig, async () => {
      await projectService.openConfig();
    }),
    vscode.commands.registerCommand(
      Commands.openSubfolder,
      async (argument: unknown) => {
        if (typeof argument === 'string') {
          await projectService.openSubfolder(argument);
        } else if (isUriLike(argument)) {
          await projectService.openSubfolder(argument);
        } else {
          void vscode.window.showWarningMessage(
            'Code Painter: could not resolve the subfolder to open.',
          );
        }
      },
    ),
    vscode.commands.registerCommand(Commands.save, async () => {
      await saveCoordinator.save();
    }),
    vscode.commands.registerCommand(Commands.switchPerspective, async () => {
      const perspectives = projectStore.getProject()?.perspectives ?? [];
      if (perspectives.length === 0) {
        void vscode.window.showInformationMessage(
          'Code Painter: no perspectives are defined.',
        );
        return;
      }

      const activeId = activePerspectiveService.getActivePerspectiveId();
      const picked = await vscode.window.showQuickPick(
        perspectives.map((perspective) => ({
          label: perspective.name,
          description: perspective.id === activeId ? 'Active' : undefined,
          perspective,
        })),
        {
          title: 'Switch Perspective',
          placeHolder: 'Select the active perspective',
        },
      );
      if (picked !== undefined) {
        activePerspectiveService.setActivePerspective(picked.perspective.id);
      }
    }),
    vscode.commands.registerCommand(Commands.selectTag, async () => {
      const perspective = activePerspectiveService.getActivePerspective();
      if (perspective === undefined) {
        void vscode.window.showWarningMessage(
          'Code Painter: activate a perspective first.',
        );
        return;
      }

      const activeTagId = activeTagService.getActiveTagId();
      const picked = await vscode.window.showQuickPick(
        perspective.tags.map((tag) => ({
          label: tag.meaning,
          description: tag.id === activeTagId ? 'Active' : undefined,
          iconPath:
            tag.id === NONE_TAG.id
              ? new vscode.ThemeIcon('circle-slash')
              : tagIconUri(tag),
          tag,
        })),
        {
          title: 'Select Tag',
          placeHolder: 'Select the active tag',
        },
      );
      if (picked !== undefined) {
        activeTagService.setActiveTag(picked.tag.id);
      }
    }),
    vscode.commands.registerCommand(Commands.focusPalette, async () => {
      try {
        await vscode.commands.executeCommand('codepainter.palette.focus');
      } catch (error) {
        logger.warn(`Palette focus command failed: ${String(error)}`);
        await vscode.commands.executeCommand(
          'workbench.view.extension.codepainter',
        );
      }
    }),
    vscode.commands.registerCommand(Commands.refresh, async () => {
      await projectService.discover();
      runsTree.refresh();
    }),
    vscode.commands.registerCommand(Commands.revealRun, async (argument: unknown) => {
      await revealStoredRange(projectService, argument, logger);
    }),
    vscode.commands.registerCommand(Commands.openPerspectiveEditor, () => {
      perspectiveController.show();
    }),
    vscode.commands.registerCommand(Commands.findRuns, async () => {
      await findRuns(projectService, activePerspectiveService, logger);
    }),
    vscode.commands.registerCommand(Commands.applyTag, async () => {
      await paintController.applyTag();
    }),
    vscode.commands.registerCommand(Commands.undoPaint, async () => {
      await paintController.undoPaint();
    }),
    vscode.commands.registerCommand(Commands.redoPaint, async () => {
      await paintController.redoPaint();
    }),
    vscode.commands.registerCommand(Commands.restoreWriteAccess, async () => {
      await editorLockService.restoreActive();
    }),
    vscode.commands.registerCommand(Commands.retryLock, async () => {
      await paintModeController.retry();
    }),
  );

  await applyInitialContextKeys();
  await projectService.discover();
  await paintModeController.refresh();
  updatePerspectiveContext();
  logger.info('Activation complete.');

  return {
    projectService,
    projectStore,
    yamlRepository,
    saveCoordinator,
    activePerspectiveService,
    activeTagService,
    documentRegistry,
    renderController,
    editTrackingController,
    fileEventController,
    statusBarController,
    editorLockService,
    undoController,
    previewController,
    paintController,
    paintModeController,
    paletteController,
    paletteView,
    perspectiveEditorPanel,
    perspectiveController,
    runsTree,
    yamlLinkProvider,
    serializeProject,
  };
}

export async function deactivate(): Promise<void> {
  if (activeSaveCoordinator !== undefined) {
    try {
      await flushWithTimeout(activeSaveCoordinator, 2000);
    } catch {
      // Best effort; the host may already be tearing down.
    }
    activeSaveCoordinator = undefined;
  }

  if (activeEditorLock !== undefined) {
    try {
      await activeEditorLock.resetAllBestEffort();
    } catch {
      // Best effort; the host may already be tearing down.
    }
    activeEditorLock = undefined;
  }

  try {
    await Promise.all([
      vscode.commands.executeCommand('setContext', ContextKeys.projectState, undefined),
      ...BOOLEAN_CONTEXT_KEYS.map((key) =>
        vscode.commands.executeCommand('setContext', key, false),
      ),
    ]);
  } catch {
    // The host may be shutting down; context keys die with the process anyway.
  }
}
