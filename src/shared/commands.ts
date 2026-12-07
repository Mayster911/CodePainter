export const Commands = {
  initialize: 'codepainter.initialize',
  openPerspectiveEditor: 'codepainter.openPerspectiveEditor',
  switchPerspective: 'codepainter.switchPerspective',
  selectTag: 'codepainter.selectTag',
  selectTagByIndex: 'codepainter.selectTagByIndex',
  nextTag: 'codepainter.nextTag',
  previousTag: 'codepainter.previousTag',
  applyTag: 'codepainter.applyTag',
  save: 'codepainter.save',
  undoPaint: 'codepainter.undoPaint',
  redoPaint: 'codepainter.redoPaint',
  findRuns: 'codepainter.findRuns',
  tagUntaggedText: 'codepainter.tagUntaggedText',
  undoBulkTag: 'codepainter.undoBulkTag',
  openConfig: 'codepainter.openConfig',
  focusPalette: 'codepainter.focusPalette',
  refresh: 'codepainter.refresh',
  revealRun: 'codepainter.revealRun',
  openSubfolder: 'codepainter.openSubfolder',
} as const;

export type CommandId = (typeof Commands)[keyof typeof Commands];
