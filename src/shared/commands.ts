export const Commands = {
  initialize: 'codepainter.initialize',
  openPerspectiveEditor: 'codepainter.openPerspectiveEditor',
  switchPerspective: 'codepainter.switchPerspective',
  selectTag: 'codepainter.selectTag',
  applyTag: 'codepainter.applyTag',
  save: 'codepainter.save',
  undoPaint: 'codepainter.undoPaint',
  redoPaint: 'codepainter.redoPaint',
  findRuns: 'codepainter.findRuns',
  tagUntaggedText: 'codepainter.tagUntaggedText',
  undoBulkTag: 'codepainter.undoBulkTag',
  restoreWriteAccess: 'codepainter.restoreWriteAccess',
  openConfig: 'codepainter.openConfig',
  reloadConfig: 'codepainter.reloadConfig',
  focusPalette: 'codepainter.focusPalette',
  refresh: 'codepainter.refresh',
  revealRun: 'codepainter.revealRun',
  openSubfolder: 'codepainter.openSubfolder',
  retryLock: 'codepainter.retryLock',
} as const;

export type CommandId = (typeof Commands)[keyof typeof Commands];
