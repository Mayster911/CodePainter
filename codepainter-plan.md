# CodePainter — Frozen Contracts & Phased Implementation Plan

Status: **contracts frozen for implementation**.  
Workspace: `D:\VibeCoding\CodePainter` (single-folder VS Code extension).  
No implementation exists yet; this document is the source of truth until the first build.

---

## 1. Product rules (frozen)

1. One project-wide `codepainter.yaml` at the opened folder root.
2. Single-folder workspace only. Multi-root workspaces are unsupported and surface an error state.
3. A nested `codepainter.yaml` is never used automatically. Warn and offer to open that subfolder.
4. Eligible files are determined by an explicit, lowercase extension list in the YAML. No wildcards.
5. A Perspective owns:
   - a stable UUID,
   - a name,
   - an ordered tag list with `none` first,
   - a set of allowed tag-overlap pairs,
   - explicit painted runs per relative file path.
6. Zero or one Perspective is active at a time. Deactivating it removes all decorations.
7. Tags:
   - `none` is reserved, fixed, transparent (`#00000000`), always exclusive, not editable, never stored in runs.
   - All other tags have a UUID, a meaning, and an `#RRGGBBAA` color.
   - IDs are never shown in the UI.
8. Runs:
   - No run IDs. File path + range identifies a run.
   - Positions are 1-based line/column, inclusive of the end position.
   - `start == end` means one character.
   - Only explicit non-`none` tags are stored.
   - Same-tag runs merge when overlapping or adjacent. Line-end to next-line-start counts as adjacent.
   - Different tags may overlap only if the pair is listed in `allowed-tag-overlaps`.
9. Painting No Tag is an eraser: it removes explicit runs and leaves the area transparent (there is no default tag or base layer).
10. Painting any other tag applies it as a layer:
    - keep existing tags that are allowed to overlap with it,
    - remove existing tags that are not allowed,
    - add the active tag over the selection.
11. Opening the CodePainter activity-bar container enters paint mode immediately:
    - the focused eligible editor becomes read-only for the session,
    - mouse drag and Shift+Arrow both create a selection,
    - the selection previews the exact result of applying the active tag,
    - Enter applies the tag to every non-empty selection,
    - the selection remains after Enter.
12. Paint mode exits when the palette view is hidden/collapsed, when an ineligible editor is focused, or when no perspective is active. Colors remain while a perspective is active.
13. Undo/redo is per file and per perspective, in memory for the session. Ctrl+Z / Ctrl+Shift+Z (Ctrl+Y on Windows) operate on paint data while in paint mode.
14. Ctrl+S saves painted runs (and the active document if dirty). Paints also flush on eligible-file save and best-effort on shutdown.
15. `CodePainter: Tag untagged text` scans every eligible project file for the active perspective and writes explicit runs of a user-chosen tag over every untagged span. It warns, shows cancellable progress, saves at the end, and offers a one-shot undo.
16. No Git integration, no merge driver, no run IDs, no default tag, no brush cursor, no whole-line mode.
17. UI and decoration rendering are verified manually; core logic is unit-tested.

---

## 2. Data contracts

### 2.1 Coordinate model

The YAML stores **1-based line/column positions**, end-inclusive. Internally, operations use **half-open UTF-16 offsets** `[start, end)`.

Definitions for a document text `T`:

- Lines are separated by `\n`, `\r\n`, or `\r`.
- `lineStart(line)` is the 0-based offset of the first character of 1-based line `line`.
- `lineLength(line)` is the number of UTF-16 code units before the line break.
- `lineBreakLength(line)` is `0`, `1`, or `2`.

A model position `{ line, column }`:

- Empty text has one empty line: `lineCount == 1`, `lineStarts == [0]`, `lineEnds == [0]`, `lineBreakLengths == [0]`. No range is representable in empty text.
- `line` is in `[1, lineCount]`.
- `column` is in `[1, lineLength(line) + 1]`.
- For `column <= lineLength(line)`, it addresses the code unit at
  `lineStart(line) + column - 1`.
- For `column == lineLength(line) + 1`, it addresses the **line break** after that line.
  This is valid only when `lineBreakLength(line) > 0`.
- Empty lines have `lineLength == 0`; column `1` addresses that line's line break.
- Columns are UTF-16 code units, matching VS Code positions. Surrogate pairs occupy two columns.
- A valid range never starts or ends inside a CRLF pair; offsets strictly inside a CRLF pair are clamped to the pair's start by the adapter.

A model range `{ start, end }` is inclusive of both positions and must cover at least one code unit. `start == end` (same line and column) addresses exactly the single code unit at that position; there is no empty stored range.

Conversion to offsets:

- `startOffset = lineStart(start.line) + (start.column - 1)`
- `endOffset = lineStart(end.line) + (end.column - 1) + unitLength(end)`
  - `unitLength(end) = 1` when `end.column <= lineLength(end.line)`
  - `unitLength(end) = lineBreakLength(end.line)` when `end.column == lineLength(end.line) + 1`
- A range spanning lines includes every intermediate line break.

Conversion from a half-open offset range `[s, e)`:

- `s` is a character offset or a line-break offset. If it is at `lineEnd(line)` and the line has a break, the position is `{ line, column: lineLength + 1 }`.
- The last covered unit starts at `e - 1` (or `e - lineBreakLength` when `e` is at the end of a line break). The end position is the character or line-break position containing that unit.
- Empty ranges are not representable.

Adjacency:

- Two same-tag runs merge when `a.endOffset == b.startOffset` (strictly adjacent), or when the gap is exactly one line break:
  `a.endOffset == lineEnd(L)` and `b.startOffset == lineEnd(L) + lineBreakLength(L)`.
- This is the only special cross-line adjacency rule.

Note: a whole-line run ending at the last character does **not** include the line break. A run ending at column `lineLength + 1` includes it. Selections that include the newline but not the next line's first character end at the line-break position.

### 2.2 TypeScript domain types

```ts
export type TagId = string;            // 'none' or lowercase UUID v4
export type PerspectiveId = string;    // lowercase UUID v4
export type HexColor = string;         // '#RRGGBBAA', uppercase

export interface Position {
  line: number;    // 1-based
  column: number;  // 1-based
}

export interface StoredRun {
  tagId: TagId;
  start: Position;
  end: Position;   // inclusive
}

export interface Tag {
  id: TagId;
  meaning: string;
  color: HexColor;
}

export interface TagPair {
  a: TagId; // a < b lexicographically
  b: TagId;
}

export interface Perspective {
  id: PerspectiveId;
  name: string;
  tags: Tag[];                       // tags[0].id === 'none'
  allowedTagOverlaps: TagPair[];     // canonical, unique
  files: Map<string, StoredRun[]>;   // relative POSIX path -> runs
}

export interface Project {
  version: 1;
  fileExtensions: string[];          // lowercase, unique
  perspectives: Perspective[];
}

export interface TextSnapshot {
  text: string;
  lineStarts: readonly number[];
  lineEnds: readonly number[];          // line-break start, or text.length
  lineBreakLengths: readonly number[];  // 0, 1, or 2
  lineCount: number;
}

export interface OffsetRun {
  tagId: TagId;
  start: number;  // half-open
  end: number;
}

export interface OffsetRange {
  start: number;  // half-open
  end: number;
}

// `${a}\u0000${b}` with a < b; used for allowed-overlap lookups.
export type PairKey = string;
```

`StoredRun` is the persisted/UI form. `OffsetRun` is the open-document runtime form. Core operations accept `TextSnapshot` + `OffsetRun[]`, and the adapter converts to/from `StoredRun`.

### 2.3 YAML schema

File name: `codepainter.yaml` at the workspace root.

```yaml
version: 1
file-extensions:
  - ts
  - tsx
  - js
perspectives:
  - id: "0f0a6f0e-6a2b-4c4e-9a2e-6a2b4c4e9a2e"
    name: "Review"
    tags:
      - id: "none"
        meaning: "No Tag"
        color: "#00000000"
      - id: "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b"
        meaning: "Not reviewed"
        color: "#D9534F80"
      - id: "9a2b3c4d-5e6f-4a70-8b8c-9d0e1f2a3b4c"
        meaning: "Reviewed"
        color: "#5CB85C80"
    allowed-tag-overlaps: []
    files:
      "src/foo.ts":
        runs:
          - tag: "9a2b3c4d-5e6f-4a70-8b8c-9d0e1f2a3b4c"
            start:
              line: 12
              column: 1
            end:
              line: 12
              column: 9
```

Field rules (all frozen):

- `version`: literal `1`. A higher version errors with "created by a newer version." Migration is a switch in `model/migrate.ts`.
- `file-extensions`: array of lowercase strings matching `^[a-z0-9][a-z0-9+_-]*$`. No dots, no `*`, no whitespace. Unique. May be empty (no eligible files).
- `perspectives`: array. IDs are lowercase UUID v4, unique. Names are trimmed, 1..80 characters, unique case-insensitively.
- Each perspective's `tags` must contain `none` as the first element. `none` has fixed meaning `No Tag` and color `#00000000`. Its ID is `none`.
- Normal tag IDs are lowercase UUID v4, unique within the perspective, and never `none`. Meanings are trimmed, 1..80 characters, unique case-insensitively within the perspective. Colors match `^#[0-9A-F]{8}$` after normalization.
- `allowed-tag-overlaps`: array of two-element arrays. Both IDs exist in the same perspective, neither is `none`, the two IDs differ. Store each pair once, sorted so `a < b`.
- `files`: map of relative POSIX paths to `{ runs: StoredRun[] }`. Only files with at least one run are serialized. Empty file maps are omitted.
- Paths are relative to the root, use `/`, have no leading `./`, and must not escape the root. Normalize `\` to `/` on load. Compare case-insensitively on Windows, case-sensitively elsewhere.
- A run's `tag` is an existing non-`none` tag. `start`/`end` are structurally valid positions with `start <= end`.
- Same-tag runs are normalized (merged/sorted) on load and after every mutation. Cross-tag overlaps are validated against `allowed-tag-overlaps`; a disallowed overlap is a project error, not silently repaired.
- Serialization is deterministic: `version`, `file-extensions`, `perspectives`; tags in array order with `none` first; overlap pairs sorted; file keys sorted; runs sorted by start position then tag ID. 2-space indent, block style, no line wrapping, no YAML aliases.
- Comments are not preserved. The extension owns the file content.

### 2.4 Load-time normalization and validation

On load, `YamlRepository` parses with `yaml`, applies `migrate`, validates with `zod`, then normalizes:

1. Ensure every perspective has `none` first with the exact reserved meaning/color. Insert or fix it. Missing `none` is repaired, not an error.
2. Reject duplicate tag IDs, duplicate meanings, duplicate perspective IDs, duplicate names, and invalid overlap references.
3. Merge same-tag overlapping/adjacent runs and sort. This is a safe repair.
4. Reject disallowed cross-tag overlaps with a `ProjectError` containing the perspective, file, and range.
5. Ensure paths are normalized and contained by the root. On case-insensitive file systems, two keys that differ only by case are a `ProjectError` naming both keys (never merged silently).
6. If normalization changed the model, mark the project dirty so the next save writes the canonical form.
7. Validate actual file bounds only when a document is opened or scanned; closed files cannot be checked.

Invalid YAML produces an `invalid-config` state with the parser message and line/column. The extension never guesses at a broken file.

### 2.5 Paint operations

Core entry point:

```ts
applyToSelections(
  runs: readonly OffsetRun[],
  selections: readonly OffsetRange[],
  activeTagId: TagId,
  allowed: ReadonlySet<PairKey>,
  snapshot: TextSnapshot,
): OffsetRun[]
```

The function is pure; it returns a new sorted/normalized run list. The preview calls it on a copy. Enter calls it on the real store, pushes undo, and marks dirty.

Selection normalization:

1. Drop empty selections.
2. Sort by start, then merge overlapping selections. Adjacent selections may be merged (same result).
3. Process each merged selection independently.

For each selection range `[s, e)`:

- **Active tag is `none`**: remove every run's intersection with `[s, e)`. Runs are split into left/right surviving pieces; fully covered runs disappear. The area becomes untagged/transparent.
- **Active tag is a normal tag**:
  - For every existing run `U` intersecting `[s, e)`:
    - If `U.tagId === activeTagId` or `allowed(activeTagId, U.tagId)`, keep `U` unchanged.
    - Otherwise, remove `U`'s intersection with `[s, e)` (split into surviving left/right pieces).
  - Add `{ tagId: activeTagId, start: s, end: e }`.
- After all selections, normalize:
  - sort per tag,
  - merge same-tag overlapping/strictly adjacent runs,
  - merge the special line-end/next-line-start adjacency,
  - validate no disallowed cross-tag overlaps.

No-op rule: if the normalized result is deep-equal to the input, do not push undo, do not mark dirty, and do not update the tree.

Multi-cursor: one operation, one undo entry per file, all non-empty selections included.

### 2.6 Whitespace-only selections

This applies to interactive painting only, not to the bulk command.

If the selection text `snapshot.text.slice(s, e)` matches `/^\s+$/u` and the active tag is not `none`:

1. Determine the adjacent character:
   - if `s > 0`, inspect offset `s - 1`;
   - else if `e < text.length`, inspect offset `e`;
   - else no adjacent character.
2. `inherited = tagsAtOffset(runs, adjacentOffset)` — the set of all tags covering that adjacent code unit (including a line break).
3. If there is no adjacent character, fall back to `{ activeTagId }`.
4. Replace the selection's tags with exactly `inherited`:
   - remove all runs' intersections with `[s, e)`,
   - add one run per inherited tag over `[s, e)`.
5. If `inherited` is empty, the result is an erase (untagged).

If the active tag is `none`, always erase, regardless of whitespace.

The same rule is used by the preview, so the preview is never wrong about whitespace.

### 2.7 Live edit tracking

Only open eligible documents are tracked. Closed files are not updated by external editors; that limitation is documented in the UI log.

The registry keeps the previous `TextSnapshot` for each open document. On `workspace.onDidChangeTextDocument`, process `contentChanges` from last to first so earlier offsets remain valid.

For each change replacing old `[a, b)` with `n` new code units (`delta = n - (b - a)`), map every run `[s, e)`:

**Pure insertion (`b === a`)**

- `a <= s`: shift both `s` and `e` by `n` (insert at the start does not extend the run).
- `s < a < e`: keep `s`, add `n` to `e` (text typed inside a run is painted).
- `a >= e`: unchanged (insert at the end does not extend the run).

**Deletion/replacement (`b > a`)**

- `b <= s`: shift both by `delta` (change entirely before the run).
- `a >= e`: unchanged (change entirely after the run).
- Overlap:
  - `newStart = a <= s ? a : s`
  - `newEnd = b >= e ? a + n : e + delta`
  - If `newStart >= newEnd`, drop the run.
  - This paints replacement text when it overlaps the run, keeps surviving left/right pieces, and does not extend the run for changes that merely touch a boundary.

After mapping all runs:

1. Convert offsets back to positions with the new snapshot.
2. Normalize/merge and validate.
3. Update the store and mark dirty if anything changed.
4. Re-render the editor and refresh the Runs tree.

Notes:

- Text undo/redo is just another content change and follows the same mapping. Exact reversibility is best-effort.
- A whole-file replacement (external reload) is detected and logged as unsupported; the runs are left unchanged rather than mapped through a meaningless full-document replacement. The user is warned that painted ranges may be stale.
- If a file's text becomes empty, its runs are removed.
- If a file is renamed, move its runs key in every perspective (`workspace.onDidRenameFiles`). If a file is deleted, remove its runs and mark dirty (`workspace.onDidDeleteFiles`).

### 2.8 Bulk fill: `Tag untagged text`

For a file with text `T` and valid runs `R`:

1. Build the union of all run offsets. Ignore invalid/out-of-bounds runs and report them.
2. Compute the complement of that union over `[0, T.length)`.
3. For every non-empty complement interval `[s, e)`, add `{ tagId: chosen, start: positionOf(s), end: positionOfInclusive(e) }`.
4. Merge/normalize with existing runs of the chosen tag.
5. If the file's text is empty, skip it.

Whitespace is included; this command is explicit and does not use the whitespace-inheritance rule. It only fills gaps, so it never creates an overlap.

The operation is atomic across the perspective:

- Build a complete new `files` map for the active perspective.
- Only swap it in after every file has been processed and the user has not cancelled.
- On cancel, discard the new map; nothing is written.
- On success, save the YAML immediately; if the save fails, keep the result in memory, mark dirty, and show an error.
- Keep an undo snapshot of the old `files` map until the next paint mutation, perspective switch, tag/perspective edit, or project reload. The completion notification offers **Undo**; a `codepainter.undoBulkTag` command is also available while the snapshot exists.

### 2.9 Paint undo/redo

- Key: `${perspectiveId}\0${relativePath}`.
- Value: `{ undo: StoredRun[][]; redo: StoredRun[][] }`, maximum 100 entries each.
- A committed paint operation pushes the previous run list, clears redo, and updates context keys.
- Undo pops `undo`, pushes the current list to `redo`, restores the previous list, marks dirty, suspends the selection preview until the next selection change, and re-renders.
- Redo is symmetric.
- No-op operations do not create entries.
- Structural changes (tag add/edit/delete, perspective delete, project reload, bulk apply) clear the affected undo stacks. Bulk apply has its own one-shot snapshot.
- Undo stacks are memory-only and are not persisted across reloads.

### 2.10 Persistence and dirty state

- `ProjectStore` is the source of truth. Every mutation marks `dirty = true`.
- `SaveCoordinator.save()` serializes the whole project and writes `codepainter.yaml`.
- Dirty is cleared only on a successful save or a successful load. Undoing back to the saved state does not clear it.
- Config changes (perspective/tag/overlap) are not auto-saved; they mark dirty. The palette shows a dot. The perspective editor has a Save action that calls the same coordinator.
- The bulk command auto-saves at the end.
- `Ctrl+S` in paint mode calls `codepainter.save`, which saves the YAML and then saves the active eligible document if it is dirty.
- Paints also flush when an eligible document is saved (debounced 200 ms), and best-effort in `deactivate` with a 2-second timeout.
- If `codepainter.yaml` is open and dirty, saving is blocked with a clear error. The user must save or revert the YAML first.
- If the YAML is open and clean, write through a `WorkspaceEdit` replacing the full document, then save it. If it is not open, write atomically via a temp file + rename where the file system supports it; otherwise fall back to a direct full write and warn if the write is not atomic.
- A `FileSystemWatcher` reloads the config after external changes when there is no unsaved data. With unsaved data, show a conflict warning and keep memory; a `CodePainter: Reload from Disk` command discards in-memory changes after confirmation.
- A config that becomes invalid externally while there are unsaved paints keeps the last valid in-memory project and shows a warning; it does not discard the paints.

## 3. VS Code integration contracts

### 3.1 Project discovery states

`ProjectState` is one of:

```ts
type ProjectState =
  | { kind: 'no-folder' }
  | { kind: 'multi-root' }
  | { kind: 'no-config'; root: Uri; nestedConfigs: Uri[] }
  | { kind: 'nested-config'; root: Uri; nested: Uri[] }
  | { kind: 'invalid-config'; root: Uri; config: Uri; message: string; line?: number }
  | { kind: 'ready'; root: Uri; config: Uri; project: Project; nestedConfigs: Uri[] };
```

Rules:

- No workspace folder → `no-folder`. The palette says to open a folder.
- More than one workspace folder → `multi-root`. Unsupported; no rendering.
- Single folder:
  - Root config present → load it. `ready` even if nested configs also exist; the palette shows a nested warning.
  - Root config missing, nested configs found → `nested-config`. Offer **Open Subfolder**.
  - Root config missing, no nested → `no-config`. Offer **Initialize CodePainter**.
  - Root config invalid → `invalid-config` with parser details.
- Watch the root config for create/change/delete; watch for nested configs at startup and on config-file create events.
- Initialization creates `codepainter.yaml` with `version: 1`, a starter extension list, and one `Review` perspective (`No Tag`, `Not reviewed`, `Reviewed`, no overlaps). The starter list is a constant and is editable. Initialization refuses to overwrite an existing config.
- `fileExtensions` changing re-evaluates eligibility. Runs for now-ineligible files remain in YAML but are not rendered or navigated. The active editor becoming ineligible exits paint mode.
- The config file is never eligible itself.
- Eligibility of an open document requires all of: the document URI has the same scheme as the workspace folder (local `file` or a remote/virtual workspace scheme), the path is inside the root (`path.relative(root.fsPath, file.fsPath)` does not start with `..`), the final segment after the last `.` matches an allowed extension, and the file is not the root config.
- Untitled documents have no containing folder and are always ineligible.
- Extension matching lowercases the extension and compares it to the lowercase list, so `FOO.TS` is eligible on every platform using an allow-list of `ts`.
- Untitled, notebook, and diff/SCM documents (for example `git:` views) are ineligible and never painted; the same applies to any document whose URI is not contained by the workspace folder.
- Nested-config discovery uses `workspace.findFiles('**/codepainter.yaml', '**/{node_modules,.git}/**')` and excludes the root config.

### 3.2 Paint mode state machine

Paint mode is true only when all of the following hold:

1. Project state is `ready`.
2. An active perspective exists.
3. The Palette webview view is visible (`WebviewView.visible === true`).
4. `window.activeTextEditor` exists and its document is an eligible file.

Transitions are driven by:

- palette `onDidChangeVisibility`,
- `window.onDidChangeActiveTextEditor`,
- perspective activation/deactivation,
- project reload,
- document close,
- extension deactivation.

Enter paint mode:

1. Lock the active editor via `EditorLockService`.
2. Set `codepainter.paintMode = true`.
3. If a non-empty selection exists, build the preview.
4. Refresh the palette and status bar.

Exit paint mode:

1. Clear the preview and the pending outline.
2. Unlock the active editor.
3. Set `codepainter.paintMode = false`.
4. Keep perspective decorations and the active perspective.

If locking fails, do **not** enter paint mode. Show an error with **Retry**. Painting without read-only protection is unsafe.

Collapsing the Palette view or switching activity-bar containers fires visibility false and exits paint mode. This is intentional: the visible palette defines the mode.

The Runs tree is independent; it can stay visible while paint mode is off.

### 3.3 Read-only locking

Use VS Code's built-in session commands:

- `workbench.action.files.setActiveEditorReadonlyInSession`
- `workbench.action.files.setActiveEditorWriteableInSession`
- `workbench.action.files.resetActiveEditorReadonlyInSession`

These are resource-scoped and act on the active editor. `EditorLockService` therefore:

- Tracks `lockedUris: Set<string>` and `pendingUnlock: Set<string>`.
- Locks the focused eligible editor when paint mode starts or when the active editor changes while paint mode is on.
- On paint-mode exit, resets the currently active editor if it is locked; all other locked URIs go into `pendingUnlock`.
- A persistent `onDidChangeActiveTextEditor` listener resets a pending-unlock URI as soon as it becomes active and paint mode is off.
- `CodePainter: Restore Write Access` resets the active editor and leaves pending URIs to be reset on focus.
- `deactivate` best-effort resets the active editor.
- A window reload always clears session read-only state, so stale locks cannot survive a restart.
- If the built-in command is unavailable or fails, paint mode fails closed (no painting) with a clear error and a Retry action.
- Only the focused editor is locked; previously visited editors may remain read-only until they are focused again or the window reloads. This is a documented limitation of the VS Code command, not something an extension can fully override.

### 3.4 Commands, keybindings, and context keys

All command IDs are prefixed `codepainter.`.

| Command ID | Title | When |
|---|---|---|
| `codepainter.initialize` | CodePainter: Initialize Project | `codepainter.projectState == 'no-config'` |
| `codepainter.openPerspectiveEditor` | CodePainter: Manage Perspectives | project ready |
| `codepainter.switchPerspective` | CodePainter: Switch Perspective | project ready |
| `codepainter.selectTag` | CodePainter: Select Tag | perspective active |
| `codepainter.applyTag` | CodePainter: Apply Tag to Selection | `paintMode && editorTextFocus && editorHasSelection` |
| `codepainter.save` | CodePainter: Save | `paintMode && editorTextFocus` |
| `codepainter.undoPaint` | CodePainter: Undo Paint | `paintMode && editorTextFocus && canUndoPaint` |
| `codepainter.redoPaint` | CodePainter: Redo Paint | `paintMode && editorTextFocus && canRedoPaint` |
| `codepainter.findRuns` | CodePainter: Find Runs by Tag | perspective active |
| `codepainter.tagUntaggedText` | CodePainter: Tag untagged text | perspective active |
| `codepainter.undoBulkTag` | CodePainter: Undo Last Bulk Tag | `canUndoBulkTag` |
| `codepainter.restoreWriteAccess` | CodePainter: Restore Write Access | always |
| `codepainter.openConfig` | CodePainter: Open codepainter.yaml | config exists |
| `codepainter.reloadConfig` | CodePainter: Reload from Disk | config exists |
| `codepainter.focusPalette` | CodePainter: Focus Palette | always |
| `codepainter.revealRun` | (internal) Reveal Run | internal |
| `codepainter.openSubfolder` | (internal) Open Subfolder | internal |
| `codepainter.retryLock` | (internal) Retry Paint Mode Lock | internal |

Keybindings (only while painting, so normal editor behavior is untouched):

| Key | Command | When |
|---|---|---|
| `Enter` | `codepainter.applyTag` | `codepainter.paintMode && editorTextFocus && editorHasSelection` |
| `Ctrl+Z` | `codepainter.undoPaint` | `codepainter.paintMode && editorTextFocus` |
| `Ctrl+Shift+Z` | `codepainter.redoPaint` | `codepainter.paintMode && editorTextFocus` |
| `Ctrl+Y` | `codepainter.redoPaint` | `codepainter.paintMode && editorTextFocus` (Windows/Linux) |
| `Ctrl+S` | `codepainter.save` | `codepainter.paintMode && editorTextFocus` |

Context keys:

- `codepainter.projectState`: `no-folder` | `multi-root` | `no-config` | `nested-config` | `invalid-config` | `ready`
- `codepainter.perspectiveActive`: boolean
- `codepainter.paintMode`: boolean
- `codepainter.eligibleFile`: boolean
- `codepainter.hasSelection`: boolean
- `codepainter.hasUnsavedData`: boolean
- `codepainter.canUndoPaint`: boolean
- `codepainter.canRedoPaint`: boolean
- `codepainter.canUndoBulkTag`: boolean

`hasSelection` is updated from `window.onDidChangeTextEditorSelection` for the active editor. `canUndoPaint`/`canRedoPaint` reflect the current perspective + file stacks. All keys are set via `vscode.commands.executeCommand('setContext', ...)` and cleared on deactivate.

### 3.5 Palette state and message protocol

The Palette is a webview view. It owns no authoritative state. The host sends a complete `PaletteState` after every relevant change; the webview re-renders.

```ts
interface PaletteState {
  revision: number;
  projectState: 'no-folder' | 'multi-root' | 'no-config' | 'nested-config' | 'invalid-config' | 'ready';
  errorMessage?: string;
  nestedConfigs: string[];
  perspectives: Array<{ id: string; name: string }>;
  activePerspectiveId: string | null;
  tags: Array<{ id: string; meaning: string; color: string; isNone: boolean; runCount: number | null }>;
  activeTagId: string | null;
  activeFile: { path: string; eligible: boolean } | null;
  allowedExtensions: string[];
  paintMode: boolean;
  hasUnsavedData: boolean;
  canUndoPaint: boolean;
  canRedoPaint: boolean;
  canUndoBulkTag: boolean;
  readOnlyWarning?: string;
}
```

```ts
type HostToPalette =
  | { type: 'state'; state: PaletteState }
  | { type: 'error'; message: string };

type PaletteToHost =
  | { type: 'ready' }
  | { type: 'selectPerspective'; perspectiveId: string | null }
  | { type: 'selectTag'; tagId: string }
  | { type: 'save' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'managePerspectives' }
  | { type: 'initialize' }
  | { type: 'openConfig' }
  | { type: 'openSubfolder'; path: string }
  | { type: 'retryLock' };
```

All inbound messages are validated with `zod`. A new webview sends `ready` and the host replies with the current state; the webview ignores any `state` message whose `revision` is not greater than the last one it rendered.

Palette layout:

```text
┌ CODEPAINTER ──────────────────────┐
│ Perspective  [ Review        ▾ ] ⚙│
│                                   │
│ ● Painting with  Reviewed         │
│   Select text, then press Enter   │
│                                   │
│ TAGS                              │
│ ┌─────────────┐ ┌───────────────┐ │
│ │ ▨ No Tag    │ │ ■ Reviewed 12 │ │
│ └─────────────┘ └───────────────┘ │
│ ┌─────────────┐ ┌───────────────┐ │
│ │ ■ Not     3 │ │ ■ Needs    1  │ │
│ │   reviewed  │ │   discussion  │ │
│ └─────────────┘ └───────────────┘ │
│                                   │
│ [Save •] [Undo] [Redo]            │
└───────────────────────────────────┘
```

- Perspective dropdown includes **None** and **Manage…**.
- No Tag is always the first chip and uses a checkerboard/transparent swatch.
- Each normal tag chip shows a compact run-count badge (project-wide number of stored runs for that tag in the active perspective). No Tag never shows a badge (`runCount` is `null`); it is not a count of untagged text. Badges refresh whenever the palette state is re-sent.
- Clicking a tag selects it and then focuses the editor group so Shift+Arrow continues naturally.
- Clicking a tag while a selection exists refreshes the preview with the new tag.
- `Save` shows a dot when `hasUnsavedData`.
- The footer shows the active file and eligibility, or the ineligible reason.
- States:
  - no folder / multi-root: message.
  - no config: **Initialize CodePainter**.
  - nested config: warning + **Open Subfolder**.
  - invalid config: error + **Open codepainter.yaml**.
  - no perspective: perspective picker + **Manage Perspectives**.
  - no active editor: "Open a text file to paint."
  - ineligible file: "Not eligible. Allowed extensions: …".
  - ready: the palette.
- Both webviews use a strict Content-Security-Policy with a per-load nonce, `default-src 'none'`, and `localResourceRoots` limited to the extension's `dist/media` folder. No remote content, no inline event handlers.

### 3.6 Rendering

`SpanBuilder` converts `OffsetRun[]` + tag list into `Map<TagId, OffsetRange[]>`:

1. Convert stored positions to offsets with the document snapshot.
2. Drop invalid/out-of-bounds runs and log them.
3. Merge same-tag runs (already normalized, but defensive).
4. Return per-tag ranges.

`DecorationRenderer`:

- Lazily creates one `TextEditorDecorationType` per tag with `backgroundColor` = the tag's `#RRGGBBAA`.
- For each tag with ranges, calls `editor.setDecorations(type, ranges)`.
- Clears ranges for tags that no longer have runs.
- Applies to every open eligible editor for the active perspective.
- No default/base completion; untagged text is undecorated.
- Allowed overlapping tags get separate decoration types; alpha blending is the intended visual result.
- Re-renders on paint changes, undo/redo, perspective switch, tag color change, config reload, document open/change, and active editor change.
- Disposes decoration types when a tag is removed or the perspective is deactivated.

Preview:

- `PreviewController` listens to `window.onDidChangeTextEditorSelection` and `onDidChangeActiveTextEditor`.
- If paint mode and at least one non-empty selection:
  1. Compute the hypothetical run list with `applyToSelections` on a copy.
  2. Render the hypothetical list with the same decoration types.
  3. Add a separate preview-outline decoration type on each selection: 2px solid tag color (opaque version), borderRadius 2px. For No Tag, use a dashed neutral outline.
- If there is no selection, clear the preview and outline.
- After Enter, the selection remains. The preview is recomputed and equals the committed state, so there is no visual double-tint.
- After undo/redo, perspective switch, config reload, or bulk apply, suspend the preview until the next selection change so the user sees the restored state.
- Changing the active tag with a selection present re-runs the preview.
- Leaving paint mode clears the preview but leaves the committed decorations.

Performance: render whole-document ranges for v1. Log a warning if a file has more than 5,000 runs; visible-range clipping is a later optimization, not part of the frozen contract.

### 3.7 Runs tree

The Runs view is a native tree scoped to **the active file only**, grouped by tag.

- Root children: tags with at least one run in the active file, in perspective tag order. No Tag never appears.
- Group node: tag color icon, meaning, run count.
- Run node: `line:column–line:column`, a trimmed text preview, tooltip with the full text and tag.
- Clicking a run reveals the file and selects the range.
- `TreeView.description` shows the active file path.
- `TreeView.message` covers: no perspective, no active file, ineligible file, and "No painted runs in this file."
- Refreshes on active editor change, paint/undo/redo, bulk apply, perspective switch, tag edit, config reload, and document changes.
- Color icons: a helper generates a 14×14 SVG data URI per tag (colored circle/square). If data URIs fail to render in the native tree, write cached SVG files under `context.storageUri` and use file URIs. This is verified manually.
- Selecting a run does not change the active tag. In paint mode, the resulting selection previews the active tag, which is expected.
- The tree is not a project-wide navigator; use **Find Runs by Tag** for that.

### 3.8 YAML document links

`YamlLinkProvider` registers a `DocumentLinkProvider` for the root `codepainter.yaml`.

- Parse with `yaml.parseDocument` to retain node ranges.
- File path keys link to the file URI. Tooltip: `Open <path>`.
- Each run's `start` through `end` block is one link. Tooltip: `Open <path> at <start>–<end>`. Clicking opens the file and selects the range.
- A link target that no longer exists or now has an out-of-bounds range opens the file when possible, clamps the selection to the document bounds, and shows a warning instead of throwing.
- Links are recomputed on document change, debounced. Invalid YAML produces no links.
- The link command is `codepainter.revealRun` with `{ path, start, end }`.
- This works independently of the Runs tree and the active perspective; only the root config is linked.

### 3.9 Find Runs by Tag

Command `codepainter.findRuns`, available when a perspective is active.

1. Quick Pick tags with run counts, plus **All tags**.
2. Quick Pick matching runs across all eligible files for the active perspective.
   - Label: `src/foo.ts:12:1–12:9`
   - Description: tag meaning; add a short text preview only when the document is already open.
   - `matchOnDescription: true`, `matchOnDetail: true`.
3. Selecting a run opens the file and selects/reveals the range.

If there are no runs, show an information message. Works outside paint mode. If paint mode is active, selecting a run may enter the preview for the new active editor; that is acceptable.

### 3.10 Bulk tag command details

Flow:

1. Require an active perspective. Quick Pick a non-`none` tag.
2. Enumerate eligible files with `workspace.findFiles('**/*', undefined, undefined, token)`, filtered by extension, contained in the root, excluding the config and respecting `files.exclude`/`search.exclude`.
3. Show a warning with the file count:
   > This will scan **N eligible files** and add explicit “<tag>” runs for every untagged span in this perspective. This can be slow and can substantially increase the size of `codepainter.yaml`.
   > **[Continue] [Cancel]**
4. If any eligible open document is dirty, warn and offer **Save and Continue**; save them first so stored positions match disk. If saving fails, cancel.
5. Capture `perspectiveId`, `tagId`, and a project revision. Set an internal `bulkRunning` flag that rejects paint/undo/bulk commands with "CodePainter: bulk tagging is running" until the command finishes.
6. Run `withProgress({ location: Notification, title: 'CodePainter: Tagging untagged text', cancellable: true })`.
   - Process files in batches (20 at a time) and yield between batches.
   - Read each file with `workspace.openTextDocument(uri)` so VS Code handles encoding; read `document.getText()` and record its `version` if it is already open.
   - Compute the complement and add runs. Track file/span counts.
   - Check cancellation between batches. On cancel, return without applying.
   - Abort with a "project changed during the scan, please retry" message if: the perspective/tag was deleted, the project revision changed (paint, undo, structural edit, reload), or any open document's `version` changed since it was read.
7. Apply atomically, save the YAML, refresh decorations/tree, clear `bulkRunning`, and show:
   > Tagged untagged text in **N files** (**M spans**). **[Undo]**
8. Keep the undo snapshot until the next mutation. `codepainter.undoBulkTag` is enabled while it exists.

Edge cases:

- Files deleted between enumeration and read are skipped and reported.
- Invalid/out-of-bounds runs are ignored and reported; the filled complement may cover them.
- Files whose chosen tag already covers adjacent text merge normally.
- No untagged text → information message, no save.
- The command can run while paint mode is active; it clears and suspends the preview.
- `bulkRunning` is cleared on every exit path (success, cancel, abort, unexpected error) in a `finally` block, so painting is never permanently blocked.
- Starting a second bulk command while one is running is rejected by the flag; a completed second run replaces the previous snapshot (only the latest is undoable).

### 3.11 Perspective editor

A single webview panel in the editor area, opened by the gear/palette or the command. It mutates the in-memory project immediately; each message is validated on the host, and invalid edits are rejected with an error shown in the panel. The panel re-renders from host state.

Capabilities:

- List/add/rename/delete perspectives. Deleting confirms; if active, the active perspective becomes None.
- Tags: add/edit/delete except `none`; edit meaning and `#RRGGBBAA` color; reorder with up/down. No Tag stays first.
- Colors: RGB color input + alpha slider + hex text, all sending the canonical `#RRGGBBAA`.
- Allowed overlaps: a pair builder (two tag dropdowns + **Allow overlap**) and a list with remove buttons. `none` is excluded. Removing a pair is blocked while actual runs of those tags overlap; the panel explains which file(s) contain the conflict.
- Deleting a tag removes that tag's runs from every file and its overlap pairs, after confirmation showing the count.
- Structural changes clear the affected perspective's paint undo stacks.
- File extensions are **not** edited here in v1; they remain YAML-only. The palette displays the allowed list.
- Changes mark the project dirty. A Save button calls `codepainter.save`.
- Tag/perspective IDs are generated with `crypto.randomUUID()` and never shown.

### 3.12 Status bar

`StatusBarController` shows an item when a perspective is active:

- Text: `$(paintcan) <perspective name> · <active tag meaning>`
- Tooltip: "CodePainter — click to open the palette."
- Command: `codepainter.focusPalette`.
- It does not attempt arbitrary tag colors; the palette is the color reference.
- Hidden when no perspective is active.

## 4. Module layout and dependency rules

```text
src/
  extension.ts                       composition root, registrations, deactivate
  core/
    types.ts                         Position, StoredRun, OffsetRun, Tag, Project
    positions.ts                     position <-> offset, snapshots, line breaks
    ranges.ts                        union, intersection, subtraction, merge
    operations.ts                    applyToSelections, erase, whitespace inheritance
    complement.ts                    untagged span computation
    undo.ts                          generic bounded undo stack
    span-builder.ts                  OffsetRun[] -> per-tag OffsetRange[]
  model/
    schema.ts                        zod raw-YAML schema
    migrate.ts                       version switch
    normalize.ts                     none repair, merge, sort, overlap validation
    serialize.ts                     Project -> plain YAML object
    ids.ts                           UUID generation/validation
  adapters/vscode/
    text-snapshot.ts                 TextDocument -> TextSnapshot
    document-registry.ts             open documents, offsets, validation
    edit-tracker.ts                  contentChanges -> run updates
    editor-lock-service.ts           session read-only tracking
    decoration-renderer.ts           decoration types and ranges
    tree-icons.ts                    colored SVG icon helper
  services/
    project-service.ts               discovery/state machine, file enumeration
    yaml-repository.ts               load/parse/validate/write
    project-store.ts                 in-memory Project, mutations, dirty, events
    active-perspective-service.ts    active perspective persistence
    active-tag-service.ts            active tag, last-used persistence
    save-coordinator.ts              serialization, conflict handling, flush
  controllers/
    paint-mode-controller.ts         lifecycle, context keys, locking
    paint-controller.ts              apply/erase commands, undo integration
    preview-controller.ts            hypothetical state + outline
    perspective-controller.ts        tag/perspective mutations
    bulk-tag-controller.ts           enumeration, progress, atomic apply, undo snapshot
    undo-controller.ts               per-file undo/redo and context keys
    status-bar-controller.ts         status item
  ui/
    palette-view.ts                  WebviewViewProvider
    runs-tree.ts                     TreeDataProvider
    perspective-editor-panel.ts      WebviewPanel
    yaml-link-provider.ts            DocumentLinkProvider
    find-runs-quick-pick.ts          two-step Quick Pick
  ui/webview/
    palette.ts                       browser-side renderer
    perspective.ts                   browser-side editor
    shared.ts                        message helpers, CSS theme vars
  shared/
    commands.ts                      command IDs
    context-keys.ts                  context key names
    messages.ts                      discriminated unions
    constants.ts                     starter extensions, limits, colors
    logging.ts                       OutputChannel
media/
  palette.css
  perspective.css
  codepainter.svg
dist/
  extension.js
  webview/palette.js
  webview/perspective.js
  media/*.css
```

Dependency rules:

- `core/` imports no `vscode` and no Node APIs. It is pure TypeScript.
- `model/` imports `zod`, `yaml` only where parsing/serialization is involved; no `vscode`.
- `adapters/vscode/` imports `vscode` and core.
- `services/` imports core, model, and adapters; no UI.
- `controllers/` orchestrate services and emit state; they may import `vscode` and UI providers.
- `ui/` imports `vscode`, controllers, and shared types.
- `extension.ts` is the only place that constructs everything and registers disposables.

Key interfaces:

```ts
interface ProjectStore {
  getProject(): Project | null;
  getPerspective(id: string): Perspective | undefined;
  getRuns(perspectiveId: string, path: string): StoredRun[];
  setRuns(perspectiveId: string, path: string, runs: StoredRun[], source: ChangeSource): void;
  updatePerspective(id: string, mutate: (draft: Perspective) => void): void;
  isDirty(): boolean;
  markSaved(): void;
  onDidChange(listener: (change: ProjectChange) => void): Disposable;
}

interface DocumentRegistry {
  getOpen(uri: Uri): OpenDocument | undefined;
  open(uri: Uri): Promise<OpenDocument | null>;
  close(uri: Uri): void;
  validateRuns(perspective: Perspective, path: string, doc: OpenDocument): StoredRun[];
}

interface EditorLockService {
  lock(editor: TextEditor): Promise<boolean>;
  unlockActive(): Promise<void>;
  resetAllBestEffort(): Promise<void>;
}
```

Package manifest essentials:

- `"name": "codepainter"`, `"displayName": "CodePainter"`, `"version": "0.1.0"`, `"license": "MIT"`.
- `"publisher": "codepainter"` placeholder.
- `"engines": { "vscode": "^1.90.0" }`.
- `"main": "./dist/extension.js"`.
- `"activationEvents": ["onStartupFinished"]`.
- `"extensionKind": ["workspace"]`.
- `"capabilities": { "untrustedWorkspaces": { "supported": true } }`.
- `viewsContainers.activitybar`: `codepainter` with `media/codepainter.svg`.
- `views.codepainter`: `codepainter.palette` (webview), `codepainter.runs` (tree).
- All commands/keybindings/context menus from §3.4.
- View title menus:
  - Palette: Switch Perspective, Manage Perspectives, Save.
  - Runs: Find Runs by Tag, Tag untagged text, Refresh.
- No custom configuration keys in v1.

Tooling:

- TypeScript strict (`strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`).
- `esbuild` two bundles: Node extension and browser webviews. Copy CSS/SVG to `dist/`.
- `vitest` for core/model.
- `@vscode/test-cli` + `@vscode/test-electron` for a fixture workspace.
- Runtime dependencies: `yaml` and `zod` (bundled). No UI framework. No Git libraries.
- npm scripts: `compile`, `watch`, `test:unit`, `test:integration`, `package`.

## 5. Testing strategy

### Unit tests (Vitest, no VS Code)

- Position/offset conversion: LF, CRLF, CR, empty lines, trailing newline, no trailing newline, line-break positions, surrogate pairs.
- Range union/intersection/subtraction/split.
- Same-tag merge: overlap, strict adjacency, line-end/next-line-start adjacency, no merge across a blank line with content.
- Paint operations:
  - normal tag replacement,
  - No Tag erase and split,
  - allowed overlap preservation,
  - disallowed overlap removal,
  - multiple selections,
  - no-op equality,
  - whitespace inheritance (previous, file start/next, empty adjacent, line breaks, No Tag).
- Complement computation: full file, interior gaps, line-break-only gaps, empty text, invalid runs.
- Edit tracking: insertion before/at/inside/at-end/after, deletion before/inside/across end, replacement before/inside/covering, undo/redo edit, empty result, file rename/delete.
- YAML: round-trip determinism, missing/fixed `none`, duplicate IDs/meanings, invalid colors, invalid overlaps, unknown version, path normalization, empty files, run normalization.
- Undo stacks: push/undo/redo, clear, depth limit, no-op.
- Span builder: per-tag ranges, invalid runs skipped.
- Path eligibility and extension matching.
- Last-used tag fallback.

### Integration tests (extension host, fixture workspace)

- Activation states: no folder, multi-root, no config, nested config, invalid config, ready.
- Initialize writes the starter config; loading it yields the Review perspective.
- Commands are registered and guarded by context.
- Apply tag: set a selection, execute `codepainter.applyTag`, assert the YAML runs and decorations via the store/repository.
- Undo/redo commands update the YAML.
- Edit tracking: insert/delete in an open document, save, assert updated positions.
- Save on eligible document save.
- Bulk command on a 2–3 file fixture: assert complement fill, cancellation leaves no changes, undo restores.
- Read-only: best-effort `editor.edit` rejection while paint mode is active, and restoration after exit.
- YAML document links: provider returns expected link ranges (can be unit-tested with the `yaml` AST separately).
- Find Runs Quick Pick is hard to automate; cover the data selection helper as a unit test and verify the UI manually.

### Manual tests

The UI and decoration rendering are manual. The checklist is in §7.

## 6. Phased implementation plan

Each phase ends with a runnable state. Do not start the next phase until the exit criteria pass.

### Phase 0 — Scaffold and tooling

Tasks:

1. Create `package.json`, `tsconfig.json`, `.gitignore`, `.vscodeignore`, `vitest.config.ts`, `.vscode-test.mjs`.
2. Add the `esbuild` build for the extension bundle and webview bundle; copy `media/` assets to `dist/`.
3. Add a minimal `src/extension.ts` with `activate`/`deactivate` and an OutputChannel.
4. Add the activity-bar container, two empty views, and command placeholders so the extension host launches.
5. Add `LICENSE` reference (already present), README stub, and npm scripts.

Exit criteria:

- `npm run compile` succeeds.
- The extension host launches in the test fixture.
- The CodePainter activity-bar icon and two empty views appear.
- `npm run test:unit` runs (zero tests allowed at this point).

### Phase 1 — Core domain and operations

Tasks:

1. Implement `core/types.ts`, `core/positions.ts`, `core/ranges.ts`.
2. Implement `core/operations.ts`:
   - selection normalization,
   - normal-tag layering,
   - No Tag erase,
   - whitespace inheritance.
3. Implement `core/complement.ts` for bulk fill.
4. Implement same-tag merge, including line-end/next-line-start adjacency.
5. Implement `core/undo.ts` and `core/span-builder.ts`.
6. Write the full unit suite for these modules with LF/CRLF/Unicode fixtures.

Exit criteria:

- All core unit tests pass.
- No file under `src/core/` imports `vscode`.
- Preview and commit call the same function; a test asserts a copy is not mutated.
- Edge cases for empty lines, line-break positions, and surrogate pairs are covered.

### Phase 2 — YAML schema, project discovery, persistence

Tasks:

1. Implement `model/schema.ts` with `zod` and `model/migrate.ts`.
2. Implement `model/normalize.ts`:
   - `none` repair/first,
   - duplicate checks,
   - run merge/sort,
   - overlap validation,
   - path normalization.
3. Implement `model/serialize.ts` for deterministic YAML.
4. Implement `services/yaml-repository.ts`:
   - load/parse/validate,
   - atomic write,
   - open-dirty conflict handling,
   - `WorkspaceEdit` path when the config is open.
5. Implement `services/project-service.ts` and `ProjectState`:
   - single-folder detection,
   - root/nested config detection,
   - invalid-config state,
   - initialization with the starter Review perspective,
   - config watcher and reload.
6. Implement `services/save-coordinator.ts` and dirty tracking.
7. Add unit tests for schema, round-trip, normalization, and path handling.
8. Add integration tests for project states and initialization.

Exit criteria:

- A valid config loads and serializes byte-for-byte deterministically.
- Missing/invalid `none` is repaired; duplicate IDs and disallowed overlaps produce clear errors.
- Multi-root, no-folder, nested-config, no-config, and invalid-config states are visible.
- Initialize creates a usable config and refuses to overwrite.
- Save/load round-trip preserves all data.

### Phase 3 — Document adapters, rendering, edit tracking

Tasks:

1. Implement `adapters/vscode/text-snapshot.ts` and `document-registry.ts`.
2. Implement `adapters/vscode/decoration-renderer.ts` and `tree-icons.ts` helper.
3. Wire `SpanBuilder` to render committed runs for the active perspective on open eligible editors.
4. Implement `ActivePerspectiveService` with `workspaceState` persistence and restore on startup.
5. Implement `adapters/vscode/edit-tracker.ts` with the offset mapping from §2.7.
6. Implement file rename/delete handling for runs keys.
7. Add the status bar controller and active perspective/tag readout.
8. Add integration tests for rendering range conversion, edit tracking, save-on-save, and perspective switching.

Exit criteria:

- Opening a file with runs shows correct decorations; switching perspectives re-renders or clears.
- Insert/delete edits update stored positions correctly and flush on save.
- CRLF and trailing-newline files behave correctly.
- Renaming/deleting a file updates the YAML keys (after a save).
- No paint mode yet; the editor remains editable.

### Phase 4 — Paint mode and Palette

Tasks:

1. Implement the Palette webview view and host message protocol.
2. Implement `PaintModeController`:
   - visibility/active-editor/perspective/project transitions,
   - context keys,
   - enter/exit orchestration.
3. Implement `EditorLockService` with session read-only commands, tracking, pending unlock, restore command, and fail-closed behavior.
4. Implement `PreviewController` with hypothetical rendering, outline, and suspension rules.
5. Implement `PaintController` and `UndoController`:
   - Enter applies all non-empty selections,
   - No Tag erase,
   - whitespace inheritance,
   - per-file/perspective undo/redo,
   - selection retention.
6. Implement `ActiveTagService` with last-used tag persistence and fallback.
7. Wire keybindings (Enter, Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y, Ctrl+S) and the Save button.
8. Add palette states, tag grid, focus-return after tag selection, dirty dot, and perspective switching.
9. Add integration tests for apply/undo/redo/save; manually verify the visual preview and read-only behavior.

Exit criteria:

- Opening the CodePainter container enters paint mode and locks the focused eligible editor.
- Mouse and Shift+Arrow both show the exact preview; Enter applies; selection remains.
- No Tag erases to transparent; whitespace inheritance works.
- Switching tags with a selection updates the preview; clicking a tag returns focus to the editor.
- Ctrl+S saves; Ctrl+Z/Ctrl+Shift+Z work; closing the container exits paint mode and restores editing.
- A window reload clears any stale read-only state.

### Phase 5 — Runs tree, perspective editor, YAML links, Find Runs

Tasks:

1. Implement `RunsTree` scoped to the active file, tag groups, colored SVG icons, run labels/previews, navigation, and messages.
2. Implement the `PerspectiveEditorPanel`:
   - perspectives CRUD,
   - tags CRUD (except `none`), color/alpha, reorder,
   - overlap pair management with the "block removal while overlaps exist" rule,
   - tag deletion removes runs after confirmation,
   - immediate host-validated mutations and Save.
3. Implement `YamlLinkProvider` with `yaml` AST node ranges for file paths and run blocks.
4. Implement `FindRunsQuickPick` as the two-step cross-file navigator.
5. Add unit tests for tree grouping and link ranges; manual tests for the panel and Quick Pick.

Exit criteria:

- The Runs tree shows only the active file, grouped by explicit tags, and clicking a run selects it.
- Perspectives and tags can be managed; invalid edits are rejected; deleting a tag removes its runs.
- YAML file paths and run blocks are clickable and jump to the right file/range.
- Find Runs filters by tag and opens the selected run.

### Phase 6 — Bulk `Tag untagged text`

Tasks:

1. Implement `BulkTagController`:
   - tag Quick Pick,
   - eligible-file enumeration,
   - warning with file count,
   - dirty-document save prompt,
   - cancellable progress in batches,
   - complement fill per file,
   - atomic apply and auto-save,
   - one-shot undo snapshot and `undoBulkTag` command,
   - preview suspension and full refresh.
2. Add integration tests on a small fixture:
   - fills all files,
   - preserves existing runs,
   - skips empty files,
   - cancellation changes nothing,
   - undo restores exactly,
   - save failure keeps in-memory data.
3. Manually verify progress, cancel, warning, and large-project behavior.

Exit criteria:

- The command tags every untagged span in every eligible file for the active perspective.
- Existing runs and allowed overlaps are untouched.
- Cancel leaves the project unchanged.
- The YAML is saved on success; Undo restores the previous state.
- The warning is shown before any work begins.

### Phase 7 — Hardening, packaging, manual acceptance

Tasks:

1. Harden error paths:
   - invalid config while paints are unsaved,
   - external YAML conflict,
   - YAML open/dirty save block,
   - read-only command failure,
   - file read/write failures,
   - deleted files during bulk,
   - stale/out-of-bounds runs.
2. Add the `Reload from Disk` command and conflict warnings.
3. Add the nested-config warning and Open Subfolder flow.
4. Add logging for load/save/bulk/errors; do not log full file contents.
5. Review performance with a large file and a 100+ file fixture; log a warning above 5,000 runs.
6. Write the README: setup, YAML schema, painting workflow, review example, limitations.
7. Run the full manual acceptance checklist (§7).
8. Build the VSIX and verify `.vscodeignore` excludes sources/tests.

Exit criteria:

- All unit and integration tests pass.
- The manual checklist passes on Windows.
- The VSIX installs and activates from a clean profile.
- No stale read-only editors after a normal exit; reload always recovers.
- The YAML remains valid and deterministic after every operation.

## 7. Manual acceptance checklist

### Project states

- [ ] No folder open → palette says to open a folder.
- [ ] Multi-root workspace → unsupported message.
- [ ] Single folder, no config → Initialize works; starter config loads.
- [ ] Nested-only config → warning + Open Subfolder.
- [ ] Root config + nested config → warning, root still used.
- [ ] Invalid YAML → parser message with line/column; no rendering.
- [ ] Config file itself is not eligible.

### Palette and tags

- [ ] Perspective dropdown switches perspectives and None.
- [ ] Tag chips show colors; No Tag is first with a checkerboard swatch.
- [ ] No Tag is not editable/deletable in the perspective editor.
- [ ] Active tag is highlighted.
- [ ] Clicking a tag returns focus to the editor.
- [ ] Tags with long meanings remain readable.
- [ ] Save dot appears after a paint or config change and clears on save.

### Painting

- [ ] Opening the CodePainter container locks the active editor.
- [ ] Typing/paste is blocked while painting.
- [ ] Mouse drag creates a selection and previews the tag.
- [ ] Shift+Arrow creates a selection and the same preview.
- [ ] Enter applies to the selection; selection remains.
- [ ] Enter with no selection does nothing.
- [ ] Multi-cursor: Enter applies to all non-empty selections.
- [ ] No Tag erases and splits runs correctly.
- [ ] Painting a normal tag over a disallowed tag replaces it.
- [ ] Painting over an allowed overlap keeps both and blends colors.
- [ ] Whitespace-only selection inherits the previous character's tag; at file start it inherits the next character's.
- [ ] Changing the active tag with a selection present re-previews.
- [ ] Undo/redo do not distort the preview; they suspend it until the selection changes.
- [ ] Closing the container exits paint mode and restores editing.
- [ ] Colors remain after closing the container while a perspective is active.
- [ ] Switching to an ineligible file exits paint mode and shows the reason.
- [ ] Split editors: the focused editor locks; returning to a previously locked editor after exit restores it on focus.

### Save, reload, edits

- [ ] Ctrl+S saves the YAML and the active dirty document.
- [ ] Paint changes survive close/reopen and window reload.
- [ ] Eligible file save flushes paint changes.
- [ ] Undo/redo work per file and per perspective.
- [ ] Insert before/at/inside/at-end/after a run updates ranges correctly.
- [ ] Delete inside/around a run splits/trims correctly.
- [ ] CRLF file positions are correct.
- [ ] Rename/delete a file updates the YAML after save.
- [ ] Config open and dirty blocks save with a clear message.
- [ ] Config open and clean saves without stale editor content.
- [ ] External config edit reloads when clean and warns when dirty.

### Runs tree, links, find

- [ ] Runs tree shows only the active file and explicit tags.
- [ ] No Tag never appears as a group.
- [ ] Clicking a run selects the correct range.
- [ ] Empty/ineligible/no-perspective messages are correct.
- [ ] YAML file path links open the file.
- [ ] YAML run block links select the range.
- [ ] Find Runs by Tag lists tags with counts and runs across files.
- [ ] Selecting a run from Find Runs opens and selects it.

### Perspective editor

- [ ] Add/rename/delete perspective.
- [ ] Add/edit/delete tag; colors with alpha.
- [ ] Reorder tags; No Tag stays first.
- [ ] Add/remove allowed overlap.
- [ ] Removing an overlap that is in use is blocked with an explanation.
- [ ] Deleting a tag removes its runs after confirmation.
- [ ] Invalid color/ID/meaning is rejected.
- [ ] Apply/Save updates the palette, tree, and decorations.

### Bulk command

- [ ] Tag picker excludes No Tag.
- [ ] Warning shows the eligible file count and tag.
- [ ] Dirty eligible documents prompt to save first.
- [ ] Progress is cancellable; cancel changes nothing.
- [ ] Every untagged span in every eligible file gets the chosen tag.
- [ ] Existing runs/overlaps are preserved.
- [ ] Empty files are skipped.
- [ ] Success notification shows file/span counts and Undo.
- [ ] Undo restores the exact previous state.
- [ ] A second bulk command replaces the undo snapshot.
- [ ] Save failure keeps the result dirty and reports the error.

### Robustness

- [ ] Read-only command failure fails closed with a Retry.
- [ ] Restore Write Access resets the active editor.
- [ ] Window reload clears stale read-only state.
- [ ] Large file (10k+ lines) remains usable; rendering warning logged above 5,000 runs.
- [ ] 100+ file bulk operation shows progress and does not freeze the UI.
- [ ] No crashes with missing files, deleted files, or malformed YAML.

## 8. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Session read-only commands are built-in, resource-scoped, and not a stable extension API. | Fail closed, track locked URIs, pending unlock on focus, explicit Restore Write Access, window reload always clears. |
| Previously visited editors remain read-only until focused after exit. | Documented limitation; reset-on-focus listener; restore command; reload. |
| Palette collapse hides the view and exits paint mode. | Intentional: the visible palette defines the mode; colors remain; re-expand to resume. |
| Decorations have no z-index; overlapping tags blend by alpha. | Exact preview uses the same rendering; allowed overlaps are intentionally blended. |
| Whole-document decorations are expensive for huge run counts. | v1 renders all; log above 5,000 runs; visible-range clipping is a later optimization. |
| Bulk command scans/writes many files and can produce a large YAML. | Explicit warning with file count, cancellable progress, batching, atomic apply, one-shot undo, auto-save. |
| External on-disk edits are not tracked. | Only live open-document edits are supported; whole-file replacements warn; user can repaint. |
| YAML open/dirty conflicts. | Block save with a clear message; WorkspaceEdit when clean; external-change warnings; Reload from Disk. |
| Surrogate pairs can be split by ranges. | Positions are UTF-16 code units like VS Code; tests cover conversion; no visual half-character issue in practice. |
| Tag/overlap edits can invalidate existing runs. | Structural edits clear undo stacks; overlap removal is blocked while conflicts exist; tag deletion confirms and removes runs. |
| No Git repair/merge driver. | Out of scope by decision. The YAML is a normal file; users may version it themselves. |

## 9. Deferred and out of scope

- Multi-root workspaces.
- Automatic reconciliation of external/on-disk edits.
- A custom editor surface, brush cursor, or freehand painting.
- Whole-line mode toggle (selecting full lines is sufficient).
- Default/base tag and hide-default toggle.
- Git integration, merge driver, run IDs.
- Editing `file-extensions` in the perspective editor (YAML-only in v1).
- Visible-range decoration clipping.
- Non-UTF-8 bulk reads are handled by `workspace.openTextDocument`; no separate encoding setting.

## 10. Definition of done

The extension is done for v1 when:

1. All frozen contracts in §2–§3 are implemented without deviation.
2. Unit and integration tests pass.
3. The manual acceptance checklist in §7 passes.
4. The VSIX installs in a clean VS Code profile and survives a reload.
5. The README documents the YAML schema, painting workflow, review example, and the read-only/limitation notes.

