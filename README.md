# Code Painter

Tag ranges of text in your workspace and render them as colored blocks.

## Typical workflow

1. Open your workspace in Visual Studio Code.
2. Open the **Code Painter** activity-bar container and pick a perspective and tag.
3. Select text in an eligible file; the editor remains editable while you paint.
4. Press **Alt+Enter** to apply the active tag to the selection.
5. Switch tags with **Alt+0** (No Tag) and **Alt+1**–**Alt+9**, or cycle with **Alt+.** / **Alt+,**.
6. Save with **Ctrl+S**; metadata and tagged text runs are stored in `codepainter.yaml` in the workspace root.

## Development

Requires Node.js 20 or newer and VS Code 1.90 or newer.

```sh
npm install
npm run compile          # typecheck + build dist/extension.js and webviews
npm run watch            # rebuild on change
npm run test:unit        # Vitest (core/model tests, no VS Code)
npm run test:integration # VS Code extension-host smoke tests
npm run package          # build a VSIX
```

Press **F5** in VS Code to launch an Extension Development Host.

## Repository layout

- `src/core/` — pure domain logic (no `vscode` imports).
- `src/model/` — YAML schema, migration, normalization, serialization.
- `src/adapters/vscode/` — VS Code adapters.
- `src/services/` — project, document, persistence, and undo services.
- `src/controllers/` — command/state orchestration.
- `src/ui/` — webviews, tree views, Quick Picks, document links.
- `media/` — icons and styles copied into `dist/`.

The frozen contracts and phased implementation plan live in the repository's
`codepainter-plan.md`.

## License

MIT
