import * as vscode from 'vscode';
import type { Project } from './core/types';
import { serializeProject } from './model/serialize';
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
  [Commands.switchPerspective, 'Switch Perspective'],
  [Commands.selectTag, 'Select Tag'],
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

  context.subscriptions.push(logger, projectService);
  activeSaveCoordinator = saveCoordinator;
  logger.info(`Activating ${EXTENSION_ID}.`);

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
  logger.info('Activation complete.');

  return {
    projectService,
    projectStore,
    yamlRepository,
    saveCoordinator,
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
