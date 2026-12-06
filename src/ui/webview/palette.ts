import type {
  HostToPalette,
  PaletteState,
  PaletteTagState,
} from '../../shared/messages';

declare function acquireVsCodeApi(): {
  postMessage(message: unknown): void;
};

const appElement = document.getElementById('app');
const errorBanner = document.getElementById('error-banner');

if (appElement === null) {
  throw new Error('Code Painter palette root is missing.');
}

const app = appElement;

const vscode = acquireVsCodeApi();
let lastRevision = -1;

function post(message: unknown): void {
  vscode.postMessage(message);
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function action(
  label: string,
  className: string,
  onClick: () => void,
): HTMLButtonElement {
  const button = element('button', className, label);
  button.type = 'button';
  button.addEventListener('click', onClick);
  return button;
}

function option(value: string, label: string): HTMLOptionElement {
  const node = element('option');
  node.value = value;
  node.textContent = label;
  return node;
}

function showError(message: string): void {
  if (errorBanner === null) {
    return;
  }
  errorBanner.textContent = message;
  errorBanner.hidden = false;
}

function clearError(): void {
  if (errorBanner === null) {
    return;
  }
  errorBanner.textContent = '';
  errorBanner.hidden = true;
}

function tagMeaning(state: PaletteState): string {
  const active = state.tags.find((tag) => tag.id === state.activeTagId);
  return active?.meaning ?? 'No Tag';
}

function renderHeader(state: PaletteState): HTMLElement {
  const header = element('div', 'palette-header');
  header.append(element('div', 'palette-title', 'Code Painter'));

  if (state.projectState !== 'ready') {
    return header;
  }

  const row = element('div', 'perspective-row');
  row.append(element('span', 'palette-label', 'Perspective'));

  const select = element('select', 'perspective-select');
  select.append(option('', 'None'));
  for (const perspective of state.perspectives) {
    select.append(option(perspective.id, perspective.name));
  }
  select.append(option('__manage__', 'Manage…'));
  select.value = state.activePerspectiveId ?? '';
  select.addEventListener('change', () => {
    const value = select.value;
    if (value === '__manage__') {
      post({ type: 'managePerspectives' });
      select.value = state.activePerspectiveId ?? '';
      return;
    }
    post({
      type: 'selectPerspective',
      perspectiveId: value === '' ? null : value,
    });
  });
  row.append(select);

  const manage = action('⚙', 'icon-button', () => {
    post({ type: 'managePerspectives' });
  });
  manage.title = 'Manage Perspectives';
  row.append(manage);

  header.append(row);
  return header;
}

function messageBox(title: string, detail: string): HTMLElement {
  const box = element('div', 'message');
  box.append(element('div', 'message-title', title));
  if (detail.length > 0) {
    box.append(element('div', 'message-detail', detail));
  }
  return box;
}

function withAction(
  box: HTMLElement,
  label: string,
  onClick: () => void,
): HTMLElement {
  const actions = element('div', 'message-actions');
  actions.append(action(label, 'action-button primary', onClick));
  box.append(actions);
  return box;
}

function renderNestedPaths(paths: readonly string[]): HTMLElement {
  const list = element('div', 'nested-list');
  for (const path of paths) {
    const row = element('div', 'nested-row');
    row.append(element('span', 'nested-path', path));
    row.append(
      action('Open', 'action-button', () => {
        post({ type: 'openSubfolder', path });
      }),
    );
    list.append(row);
  }
  return list;
}

function renderNested(state: PaletteState): HTMLElement {
  const box = messageBox(
    'Nested codepainter.yaml found',
    'Open the subfolder that contains the configuration.',
  );
  if (state.nestedConfigs.length > 0) {
    box.append(renderNestedPaths(state.nestedConfigs));
  }
  return box;
}

function renderNestedWarning(state: PaletteState): HTMLElement {
  const box = messageBox(
    'Nested codepainter.yaml found',
    'The configuration in this folder is active. Nested configurations are not used.',
  );
  box.classList.add('warning');
  if (state.nestedConfigs.length > 0) {
    box.append(renderNestedPaths(state.nestedConfigs));
  }
  return box;
}

function renderBody(state: PaletteState): HTMLElement {
  switch (state.projectState) {
    case 'no-folder':
      return messageBox(
        'No folder open',
        'Open a single folder to use Code Painter.',
      );
    case 'multi-root':
      return messageBox(
        'Multi-root workspace',
        'Code Painter supports a single-folder workspace only.',
      );
    case 'no-config':
      return withAction(
        messageBox(
          'No codepainter.yaml',
          'Initialize the project to create a starter configuration.',
        ),
        'Initialize Code Painter',
        () => post({ type: 'initialize' }),
      );
    case 'nested-config':
      return renderNested(state);
    case 'invalid-config':
      return withAction(
        messageBox(
          'Invalid codepainter.yaml',
          state.errorMessage ?? 'The configuration could not be parsed.',
        ),
        'Open codepainter.yaml',
        () => post({ type: 'openConfig' }),
      );
    case 'ready':
      return renderReady(state);
  }
}

function renderReady(state: PaletteState): HTMLElement {
  const body = element('div', 'palette-body');
  if (state.nestedConfigs.length > 0) {
    body.append(renderNestedWarning(state));
  }

  if (state.perspectives.length === 0) {
    body.append(
      withAction(
        messageBox(
          'No perspectives yet',
          'Create a perspective to start painting.',
        ),
        'Manage Perspectives',
        () => post({ type: 'managePerspectives' }),
      ),
    );
    return body;
  }

  if (state.activePerspectiveId === null) {
    body.append(
      withAction(
        messageBox(
          'No perspective selected',
          'Choose a perspective in the header to start painting.',
        ),
        'Manage Perspectives',
        () => post({ type: 'managePerspectives' }),
      ),
    );
    return body;
  }

  body.append(renderStatus(state));
  body.append(renderTags(state));
  return body;
}

function renderStatus(state: PaletteState): HTMLElement {
  const status = element('div', 'paint-status');
  const dot = element('span', 'status-dot');
  const title = element('div', 'status-title');
  const hint = element('div', 'status-hint');

  if (state.paintMode) {
    dot.classList.add('active');
    title.textContent = `Painting with ${tagMeaning(state)}`;
    hint.textContent = 'Select text, then press Enter.';
  } else if (state.readOnlyWarning !== undefined) {
    dot.classList.add('warning');
    title.textContent = 'Painting is paused';
    hint.textContent = state.readOnlyWarning;
  } else if (state.activeFile === null) {
    title.textContent = 'Open a text file to paint.';
  } else if (!state.activeFile.eligible) {
    title.textContent = 'Not eligible';
    hint.textContent = `Allowed extensions: ${state.allowedExtensions.join(', ')}`;
  } else {
    title.textContent = 'Painting is off';
    hint.textContent =
      'Open the palette and focus an eligible editor to paint.';
  }

  status.append(dot, title);
  if (hint.textContent !== '') {
    status.append(hint);
  }
  if (!state.paintMode && state.readOnlyWarning !== undefined) {
    status.append(
      action('Retry', 'action-button status-retry', () => {
        post({ type: 'retryLock' });
      }),
    );
  }
  return status;
}

function renderTags(state: PaletteState): HTMLElement {
  const section = element('div', 'tags-section');
  section.append(element('div', 'section-label', 'Tags'));

  const grid = element('div', 'tags-grid');
  for (const tag of state.tags) {
    grid.append(renderTagChip(tag, state.activeTagId));
  }
  section.append(grid);
  return section;
}

function renderTagChip(
  tag: PaletteTagState,
  activeTagId: string | null,
): HTMLButtonElement {
  const chip = element('button', 'tag-chip');
  chip.type = 'button';
  if (tag.isNone) {
    chip.classList.add('none');
  }
  if (tag.id === activeTagId) {
    chip.classList.add('active');
  }

  const swatch = element('span', 'swatch');
  if (tag.isNone) {
    swatch.classList.add('none-swatch');
  } else {
    swatch.style.backgroundColor = tag.color;
  }

  chip.append(swatch, element('span', 'tag-meaning', tag.meaning));
  if (tag.runCount !== null) {
    chip.append(element('span', 'tag-count', String(tag.runCount)));
  }

  chip.title = tag.isNone
    ? 'No Tag (erase)'
    : `${tag.meaning} — ${tag.runCount ?? 0} run(s)`;
  chip.addEventListener('click', () => {
    post({ type: 'selectTag', tagId: tag.id });
  });
  return chip;
}

function renderFooter(state: PaletteState): HTMLElement {
  const footer = element('div', 'palette-footer');

  const actions = element('div', 'footer-actions');
  const save = action(
    state.hasUnsavedData ? 'Save •' : 'Save',
    state.hasUnsavedData ? 'action-button primary dirty' : 'action-button primary',
    () => post({ type: 'save' }),
  );

  const undo = action('Undo', 'action-button', () => post({ type: 'undo' }));
  undo.disabled = !state.canUndoPaint;

  const redo = action('Redo', 'action-button', () => post({ type: 'redo' }));
  redo.disabled = !state.canRedoPaint;

  actions.append(save, undo, redo);
  footer.append(actions);

  const file = state.activeFile;
  const fileText =
    file === null
      ? 'No active file'
      : `${file.path}${file.eligible ? '' : ' — not eligible'}`;
  footer.append(element('div', 'file-status', fileText));

  return footer;
}

function render(state: PaletteState): void {
  clearError();
  app.replaceChildren();
  app.append(renderHeader(state));
  app.append(renderBody(state));
  if (state.projectState === 'ready') {
    app.append(renderFooter(state));
  }
}

window.addEventListener('message', (event: MessageEvent<unknown>) => {
  const message = event.data as HostToPalette | undefined;
  if (message === undefined) {
    return;
  }

  if (message.type === 'error') {
    showError(message.message);
    return;
  }

  if (message.type !== 'state') {
    return;
  }
  if (message.state.revision <= lastRevision) {
    return;
  }
  lastRevision = message.state.revision;
  render(message.state);
});

vscode.postMessage({ type: 'ready' });

export {};
