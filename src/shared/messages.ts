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
  hasUnsavedData: boolean;
  canUndoPaint: boolean;
  canRedoPaint: boolean;
  canUndoBulkTag: boolean;
  readOnlyWarning?: string;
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
  z.object({ type: z.literal('managePerspectives') }),
  z.object({ type: z.literal('initialize') }),
  z.object({ type: z.literal('openConfig') }),
  z.object({ type: z.literal('openSubfolder'), path: z.string() }),
  z.object({ type: z.literal('retryLock') }),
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
