import * as vscode from 'vscode';
import { Commands } from './shared/commands';
import { ContextKeys } from './shared/context-keys';
import { EXTENSION_ID, OUTPUT_CHANNEL_NAME } from './shared/constants';
import { Logger } from './shared/logging';
import { PaletteView } from './ui/palette-view';
import { RunsTree } from './ui/runs-tree';

/** Commands whose behavior arrives in later phases. */
const PLACEHOLDER_COMMANDS: ReadonlyArray<readonly [string, string]> = [
  [Commands.initialize, 'Initialize Project'],
  [Commands.openPerspectiveEditor, 'Manage Perspectives'],
  [Commands.switchPerspective, 'Switch Perspective'],
  [Commands.selectTag, 'Select Tag'],
  [Commands.applyTag, 'Apply Tag to Selection'],
  [Commands.save, 'Save'],
  [Commands.undoPaint, 'Undo Paint'],
  [Commands.redoPaint, 'Redo Paint'],
  [Commands.findRuns, 'Find Runs by Tag'],
  [Commands.tagUntaggedText, 'Tag untagged text'],
  [Commands.undoBulkTag, 'Undo Last Bulk Tag'],
  [Commands.restoreWriteAccess, 'Restore Write Access'],
  [Commands.openConfig, 'Open codepainter.yaml'],
  [Commands.reloadConfig, 'Reload from Disk'],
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

async function applyInitialContextKeys(): Promise<void> {
  await Promise.all([
    vscode.commands.executeCommand('setContext', ContextKeys.projectState, 'no-config'),
    ...BOOLEAN_CONTEXT_KEYS.map((key) =>
      vscode.commands.executeCommand('setContext', key, false),
    ),
  ]);
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const logger = new Logger(OUTPUT_CHANNEL_NAME);
  context.subscriptions.push(logger);
  logger.info(`Activating ${EXTENSION_ID} (Phase 0 scaffold).`);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      PaletteView.viewType,
      new PaletteView(context.extensionUri),
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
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
          `CodePainter: ${label} is not implemented yet (Phase 0 scaffold).`,
        );
      }),
    );
  }

  context.subscriptions.push(
    vscode.commands.registerCommand(Commands.focusPalette, async () => {
      try {
        await vscode.commands.executeCommand('codepainter.palette.focus');
      } catch (error) {
        logger.warn(`Palette focus command failed: ${String(error)}`);
        await vscode.commands.executeCommand('workbench.view.extension.codepainter');
      }
    }),
    vscode.commands.registerCommand(Commands.refresh, () => {
      runsTree.refresh();
    }),
    vscode.commands.registerCommand(Commands.revealRun, (argument: unknown) => {
      logger.info(`Reveal run requested: ${JSON.stringify(argument)}`);
      void vscode.window.showInformationMessage(
        'CodePainter: run navigation is not implemented yet.',
      );
    }),
    vscode.commands.registerCommand(Commands.openSubfolder, (argument: unknown) => {
      logger.info(`Open subfolder requested: ${JSON.stringify(argument)}`);
      void vscode.window.showInformationMessage(
        'CodePainter: opening a subfolder is not implemented yet.',
      );
    }),
    vscode.commands.registerCommand(Commands.retryLock, () => {
      void vscode.window.showInformationMessage(
        'CodePainter: retrying the paint-mode lock is not implemented yet.',
      );
    }),
  );

  await applyInitialContextKeys();
  logger.info('Activation complete.');
}

export async function deactivate(): Promise<void> {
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
