import * as vscode from 'vscode';
import { DecorationRenderer } from './adapters/vscode/decoration-renderer';
import { DocumentRegistry } from './adapters/vscode/document-registry';
import { tagIconUri } from './adapters/vscode/tree-icons';
import { EditTrackingController } from './controllers/edit-tracking-controller';
import { FileEventController } from './controllers/file-event-controller';
import { RenderController } from './controllers/render-controller';
import { StatusBarController } from './controllers/status-bar-controller';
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
import { PaletteView, statusForProjectState } from './ui/palette-view';
import { RunsTree } from './ui/runs-tree';

/** Commands whose behavior arrives in later phases. */
const PLACEHOLDER_COMMANDS: ReadonlyArray<readonly [string, string]> = [
  [Commands.openPerspectiveEditor, 'Manage Perspectives'],
  [Commands.applyTag, 'Apply Tag to Selection'],
  [Commands.undoPaint, 'Undo Paint'],
  [Commands.redoPaint, 'Redo Paint'],
  [Commands.findRuns, 'Find Runs by Tag'],
  [Commands.tagUntaggedText, 'Tag untagged text'],
  [Commands.undoBulkTag, 'Undo Last Bulk Tag'],
  [Commands.restoreWriteAccess, 'Restore Write Access'],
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
  );
  activeSaveCoordinator = saveCoordinator;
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

  const paletteView = new PaletteView(context.extensionUri);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      PaletteView.viewType,
      paletteView,
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
  );

  const updatePalette = (): void => {
    paletteView.setStatus(
      statusForProjectState(
        projectService.getState(),
        projectStore.isDirty(),
      ),
    );
  };
  context.subscriptions.push(
    projectService.onDidChange(updatePalette),
    projectStore.onDidChange(updatePalette),
  );

  const runsTree = new RunsTree();
  const runsView = vscode.window.createTreeView(RunsTree.viewType, {
    treeDataProvider: runsTree,
  });
  runsView.message = 'No active file.';
  context.subscriptions.push(runsView, runsTree);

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
    vscode.commands.registerCommand(Commands.revealRun, (argument: unknown) => {
      logger.info(`Reveal run requested: ${JSON.stringify(argument)}`);
      void vscode.window.showInformationMessage(
        'Code Painter: run navigation is not implemented yet.',
      );
    }),
    vscode.commands.registerCommand(Commands.retryLock, () => {
      void vscode.window.showInformationMessage(
        'Code Painter: retrying the paint-mode lock is not implemented yet.',
      );
    }),
  );

  await applyInitialContextKeys();
  await projectService.discover();
  updatePalette();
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
