import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';

const EXTENSION_ID = 'codepainter.codepainter';

const EXPECTED_COMMANDS = [
  'codepainter.initialize',
  'codepainter.openPerspectiveEditor',
  'codepainter.switchPerspective',
  'codepainter.selectTag',
  'codepainter.applyTag',
  'codepainter.save',
  'codepainter.undoPaint',
  'codepainter.redoPaint',
  'codepainter.findRuns',
  'codepainter.tagUntaggedText',
  'codepainter.undoBulkTag',
  'codepainter.restoreWriteAccess',
  'codepainter.openConfig',
  'codepainter.focusPalette',
  'codepainter.refresh',
];

suite('Code Painter Phase 0 scaffold', () => {
  test('activates and registers the contributed commands', async () => {
    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} should be discoverable`);

    await extension.activate();
    assert.equal(extension.isActive, true, 'extension should be active');

    const commands = await vscode.commands.getCommands(true);
    for (const id of EXPECTED_COMMANDS) {
      assert.ok(commands.includes(id), `missing command: ${id}`);
    }
    assert.equal(
      commands.includes('codepainter.reloadConfig'),
      false,
      'the manual reload command should not exist',
    );

    // Focus commands are generated for contributed views.
    assert.ok(
      commands.includes('codepainter.palette.focus'),
      'the palette view should be focusable',
    );
    assert.ok(
      commands.includes('codepainter.runs.focus'),
      'the runs view should be focusable',
    );
  });
});
