import { z } from 'zod';

export type PaletteProjectState =
  | 'no-folder'
  | 'multi-root'
  | 'no-config'
  | 'nested-config'
  | 'invalid-config'
  | 'ready';

export interface PaletteTagState {
  id: string;
  meaning: string;
  color: string;
  isNone: boolean;
  runCount: number | null;
}

export interface PalettePerspectiveState {
  id: string;
  name: string;
}

export interface PaletteFileState {
  path: string;
  eligible: boolean;
}

/**
 * Complete host-owned palette state. The webview never keeps authoritative
 * state; it re-renders whenever a newer revision arrives.
 */
export interface PaletteState {
  revision: number;
  projectState: PaletteProjectState;
  errorMessage?: string;
  nestedConfigs: string[];
  perspectives: PalettePerspectiveState[];
  activePerspectiveId: string | null;
  tags: PaletteTagState[];
  activeTagId: string | null;
  activeFile: PaletteFileState | null;
  allowedExtensions: string[];
  paintMode: boolean;
  applyTagShortcut?: string;
  hasUnsavedData: boolean;
  canUndoPaint: boolean;
  canRedoPaint: boolean;
  canUndoBulkTag: boolean;
}

export type HostToPalette =
  | { type: 'state'; state: PaletteState }
  | { type: 'error'; message: string };

const paletteToHostSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({
    type: z.literal('selectPerspective'),
    perspectiveId: z.string().nullable(),
  }),
  z.object({ type: z.literal('selectTag'), tagId: z.string() }),
  z.object({ type: z.literal('save') }),
  z.object({ type: z.literal('undo') }),
  z.object({ type: z.literal('redo') }),
  z.object({ type: z.literal('trim') }),
  z.object({ type: z.literal('managePerspectives') }),
  z.object({ type: z.literal('initialize') }),
  z.object({ type: z.literal('openConfig') }),
  z.object({ type: z.literal('openSubfolder'), path: z.string() }),
]);

export type PaletteToHost = z.infer<typeof paletteToHostSchema>;

/** Validate an inbound webview message. Invalid messages are ignored. */
export function parsePaletteMessage(
  raw: unknown,
): { ok: true; message: PaletteToHost } | { ok: false; error: string } {
  const result = paletteToHostSchema.safeParse(raw);
  if (!result.success) {
    return { ok: false, error: result.error.message };
  }
  return { ok: true, message: result.data };
}

export interface PerspectiveEditorTagState {
  id: string;
  meaning: string;
  color: string;
  isNone: boolean;
  runCount: number;
}

export interface PerspectiveEditorOverlapState {
  a: string;
  b: string;
}

export interface PerspectiveEditorPerspectiveState {
  id: string;
  name: string;
  isActive: boolean;
  tags: PerspectiveEditorTagState[];
  overlaps: PerspectiveEditorOverlapState[];
}

/**
 * Complete host-owned perspective-editor state. Mutations are validated by
 * the host; the webview only renders the latest revision.
 */
export interface PerspectiveEditorState {
  revision: number;
  ready: boolean;
  message?: string;
  fileExtensions: string[];
  perspectives: PerspectiveEditorPerspectiveState[];
  activePerspectiveId: string | null;
}

export type HostToPerspectiveEditor =
  | { type: 'state'; state: PerspectiveEditorState }
  | { type: 'error'; message: string };

const idSchema = z.string().min(1).max(64);
const textSchema = z.string().max(200);
const colorSchema = z.string().max(9);

const perspectiveToHostSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({
    type: z.literal('addFileExtension'),
    extension: textSchema,
  }),
  z.object({
    type: z.literal('removeFileExtension'),
    extension: textSchema,
  }),
  z.object({ type: z.literal('addPerspective'), name: textSchema }),
  z.object({
    type: z.literal('renamePerspective'),
    perspectiveId: idSchema,
    name: textSchema,
  }),
  z.object({
    type: z.literal('deletePerspective'),
    perspectiveId: idSchema,
  }),
  z.object({
    type: z.literal('addTag'),
    perspectiveId: idSchema,
    meaning: textSchema,
    color: colorSchema,
  }),
  z.object({
    type: z.literal('updateTag'),
    perspectiveId: idSchema,
    tagId: idSchema,
    meaning: textSchema,
    color: colorSchema,
  }),
  z.object({
    type: z.literal('deleteTag'),
    perspectiveId: idSchema,
    tagId: idSchema,
  }),
  z.object({
    type: z.literal('moveTag'),
    perspectiveId: idSchema,
    tagId: idSchema,
    direction: z.union([z.literal('up'), z.literal('down')]),
  }),
  z.object({
    type: z.literal('addOverlap'),
    perspectiveId: idSchema,
    a: idSchema,
    b: idSchema,
  }),
  z.object({
    type: z.literal('removeOverlap'),
    perspectiveId: idSchema,
    a: idSchema,
    b: idSchema,
  }),
  z.object({ type: z.literal('save') }),
]);

export type PerspectiveToHost = z.infer<typeof perspectiveToHostSchema>;

/** Validate an inbound perspective-editor message. Invalid messages are ignored. */
export function parsePerspectiveMessage(
  raw: unknown,
):
  | { ok: true; message: PerspectiveToHost }
  | { ok: false; error: string } {
  const result = perspectiveToHostSchema.safeParse(raw);
  if (!result.success) {
    return { ok: false, error: result.error.message };
  }
  return { ok: true, message: result.data };
}

export type FindRunsFilter = string;

export interface FindRunsTagState {
  id: string;
  meaning: string;
  color: string;
  runCount: number;
}

export interface FindRunsResultState {
  id: string;
  path: string;
  start: { line: number; column: number };
  end: { line: number; column: number };
  label: string;
  /** `null` means the reserved No Tag / untagged text. */
  tagId: string | null;
  tagMeaning: string;
  color?: string;
  preview?: string;
}

export interface FindRunsState {
  revision: number;
  ready: boolean;
  message?: string;
  perspectiveName?: string;
  tags: FindRunsTagState[];
  filter: FindRunsFilter;
  results: FindRunsResultState[];
  loading: boolean;
  truncated: boolean;
}

export type HostToFindRuns =
  | { type: 'state'; state: FindRunsState }
  | { type: 'error'; message: string };

const findRunsToHostSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({ type: z.literal('refresh') }),
  z.object({
    type: z.literal('setFilter'),
    filter: z.string().min(1).max(64),
  }),
  z.object({
    type: z.literal('reveal'),
    id: z.string().min(1).max(500),
  }),
]);

export type FindRunsToHost = z.infer<typeof findRunsToHostSchema>;

/** Validate an inbound find-runs message. Invalid messages are ignored. */
export function parseFindRunsMessage(
  raw: unknown,
): { ok: true; message: FindRunsToHost } | { ok: false; error: string } {
  const result = findRunsToHostSchema.safeParse(raw);
  if (!result.success) {
    return { ok: false, error: result.error.message };
  }
  return { ok: true, message: result.data };
}
