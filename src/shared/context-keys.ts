export const ContextKeys = {
  projectState: 'codepainter.projectState',
  perspectiveActive: 'codepainter.perspectiveActive',
  paintMode: 'codepainter.paintMode',
  eligibleFile: 'codepainter.eligibleFile',
  hasSelection: 'codepainter.hasSelection',
  hasUnsavedData: 'codepainter.hasUnsavedData',
  canUndoBulkTag: 'codepainter.canUndoBulkTag',
} as const;

export type ContextKey = (typeof ContextKeys)[keyof typeof ContextKeys];
