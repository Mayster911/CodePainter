# Code Painter

Code Painter is a Visual Studio Code extension which allows you to tag ranges of code or text in your workspace and renders them as colored blocks. Tags are metadata: they live in a root `codepainter.yaml` file, while the source files themselves remain ordinary editable files.

This extension was mostly generated with AI, then reviewed by a human. 

## Typical use cases

1. Refactoring code - Identify, mark and sort pieces of code that should or shouldn't be together. Mixed layers of abstraction, mixed features or mixed concerns can be marked with separate tags, then refactored.
2. Create ground truth for AI - For example when teaching a model to detect problematic code.
3. Tracking review progress - Assume you must review thousands of lines of text. Once the scale of such a task requires several days of work, this extension becomes a progress tracking mechanism.

## Understand the limitation

Code Painter doesn't work well with code edited live, nor does is work well with external changes - incapable of repairing tags on its own, for example editing in another editor or pulling changes by version control.

## Requirements and setup

- Visual Studio Code 1.90 or newer.
- A **single-folder** workspace. Multi-root workspaces are not supported.

Open a single folder, then either:

- open the **Code Painter** activity-bar container and choose **Initialize Code
  Painter** when no configuration exists, or
- run **Code Painter: Initialize Project** from the Command Palette.

Initialization creates a starter `codepainter.yaml` in the workspace root.

After initialization, locate Code Painter in the activity bar, then see the primary sidebar to manage perspectives and select a tag to paint with.

## Painting workflow

1. Open the **Code Painter** activity-bar container.
2. Select a perspective and tag in the Palette.
3. Open an eligible file and select text.
4. Press **Alt+Enter** to apply the active tag.
5. **Ctrl+S** saves both the file you're working on and `codepainter.yaml`.

The editor remains editable while painting. Selecting text shows a hypothetical
preview, and applying a tag commits it to the project metadata.

### Tag shortcuts

- **Alt+0** — No Tag - painting with this tag erases other tags.
- **Alt+1** … **Alt+9** — the next nine tags in Palette order
- **Alt+.** / **Alt+,** — cycle to the next / previous tag, including No Tag

### Whitespace behavior

Whitespaces are assumed to carry no significant information and are ignored.

## Managing perspectives

Run **Code Painter: Settings** from the Palette or the Command
Palette. Besides perspectives, tags, and allowed tag overlaps, the editor manages
the project-wide **file extensions** that are eligible for painting.

Extensions are stored lowercase without a leading dot. Adding one makes matching
files eligible right away. Removing one keeps any stored runs in
`codepainter.yaml`, but matching files become ineligible until the extension is
added back; when tagged files use it, the editor asks for confirmation first.

## Bulk tagging

Run **Code Painter: Tag untagged text** from the Runs view title or the Command
Palette. Beware, as it can be slow and can substantially increase the size of
`codepainter.yaml`.

## Find Runs

Run **Code Painter: Find Runs** from the Runs view title or the Command Palette.
A dedicated results panel opens, where you can find every run with a given tag.

## Undo and Redo

Painting history is stored separately from VSCode's text edits.

## Trimming

Deleting a file through VS Code removes its stored runs automatically. If files
were deleted outside VS Code or while Code Painter was not running, run
**Code Painter: Trim codepainter.yaml** from the Command Palette or press
**Trim** in the Palette View to remove every stored entry whose file no longer exists
and save the cleaned configuration.

## Other Limitations

- Only single-folder workspaces are supported.
- There is no automatic default perspective; one must be selected.
- Decorations use alpha blending; overlapping tags do not have a z-index.
- Very large files or projects with more than 5,000 runs may render slowly; Code
  Painter logs a warning in the output channel.
- Bulk tagging can create a very large YAML file.
- Stale or out-of-bounds runs are ignored and logged; they are not repaired
  automatically.
- Close prompts are not available through the VS Code extension API, so Code
  Painter uses best-effort auto-save on focus loss and deactivation. Explicitly
  save when in doubt.
- Remote workspaces fall back to the default `Alt+Enter` hint because the client
  keybindings file cannot be read from the remote extension host.

## Development

- Node.js 20 or newer required for development.

```sh
npm install
npm run compile          # typecheck + build dist/extension.js and webviews
npm run watch            # rebuild on change
npm run test:unit        # Vitest (core/model tests, no VS Code)
npm run test:integration # VS Code extension-host integration tests
npm run package          # build a VSIX
```

Press **F5** in VS Code to launch an Extension Development Host.

## Configuration

```yaml
version: 1
file-extensions:
  - ts
  - tsx
perspectives:
  - id: 3f5c2f75-8c4d-4a1e-9a3e-6f0a2b7c8d91
    name: Review
    tags:
      - id: 9b2f0d43-6a71-4f5c-8b3e-2d1c0a9f8e77
        meaning: Reviewed
        color: "#5CB85C80"
      - id: 1c7a4e21-5b3d-4c9f-8e2a-7d6b0f1a3c58
        meaning: Question
        color: "#D9534F80"
    allowed-tag-overlaps: []
    files:
      src/example.ts:
        runs:
          - tag: 9b2f0d43-6a71-4f5c-8b3e-2d1c0a9f8e77
            start: { line: 1, column: 1 }
            end: { line: 1, column: 5 }
```

Schema notes:

- `file-extensions` is a lowercase list without leading dots.
- `tags` use lowercase UUID v4 ids, a unique meaning, and `#RRGGBBAA` colors.
- `allowed-tag-overlaps` is a list of tag-id pairs. Each pair is stored once in sorted order.
- `files` maps workspace-relative POSIX paths to runs. `start` and `end` are
  **1-based, inclusive** positions (`end` is the final code unit of the run).
- Paths must stay inside the workspace root. The config file itself is never
  eligible.
- The YAML is written deterministically: sorted files, sorted runs, sorted
  overlap pairs, and no aliases.

Nested `codepainter.yaml` files are detected and shown as a warning. The root
configuration remains authoritative; the Palette offers **Open Subfolder** for a
nested configuration.

## Repository layout

- `src/core/` — pure domain logic (no `vscode` imports).
- `src/model/` — YAML schema, migration, normalization, serialization.
- `src/adapters/vscode/` — VS Code adapters.
- `src/services/` — project, document, persistence, and undo services.
- `src/controllers/` — command/state orchestration.
- `src/ui/` — webviews, panels, tree views, Quick Picks, document links.
- `media/` — icons and styles copied into `dist/`.

## License

MIT
