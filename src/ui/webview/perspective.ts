import type {
  HostToPerspectiveEditor,
  PerspectiveEditorPerspectiveState,
  PerspectiveEditorState,
  PerspectiveEditorTagState,
} from '../../shared/messages';

declare function acquireVsCodeApi(): {
  postMessage(message: unknown): void;
};

const appElement = document.getElementById('app');
const errorBanner = document.getElementById('error-banner');

if (appElement === null) {
  throw new Error('Code Painter perspective editor root is missing.');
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

function button(
  label: string,
  className: string,
  onClick: () => void,
): HTMLButtonElement {
  const node = element('button', className, label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function input(
  type: string,
  className: string,
  value: string,
): HTMLInputElement {
  const node = element('input', className);
  node.type = type;
  node.value = value;
  return node;
}

function selectOption(value: string, label: string): HTMLOptionElement {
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

function rgbFromHex(color: string): string {
  return /^#[0-9A-Fa-f]{8}$/u.test(color) ? color.slice(0, 7) : '#5CB85C';
}

function alphaFromHex(color: string): number {
  return /^#[0-9A-Fa-f]{8}$/u.test(color)
    ? Number.parseInt(color.slice(7, 9), 16)
    : 128;
}

function alphaToHex(value: number): string {
  return Math.max(0, Math.min(255, value)).toString(16).padStart(2, '0');
}

function composeHex(rgb: string, alpha: number): string {
  const base = /^#[0-9A-Fa-f]{6}$/u.test(rgb) ? rgb.toUpperCase() : '#5CB85C';
  return `${base}${alphaToHex(alpha)}`.toUpperCase();
}

function normalizeHex(value: string): string | undefined {
  const trimmed = value.trim().toUpperCase();
  if (/^#[0-9A-F]{8}$/u.test(trimmed)) {
    return trimmed;
  }
  if (/^#[0-9A-F]{6}$/u.test(trimmed)) {
    return `${trimmed}FF`;
  }
  return undefined;
}

function tagName(
  perspective: PerspectiveEditorPerspectiveState,
  tagId: string,
): string {
  return (
    perspective.tags.find((tag) => tag.id === tagId)?.meaning ?? tagId
  );
}

function renderTagRow(
  perspective: PerspectiveEditorPerspectiveState,
  tag: PerspectiveEditorTagState,
): HTMLElement {
  const row = element('div', 'tag-row');
  if (tag.isNone) {
    row.classList.add('reserved');
    const swatch = element('span', 'swatch none-swatch');
    row.append(swatch, element('span', 'tag-meaning', tag.meaning));
    row.append(element('span', 'reserved-label', 'reserved'));
    return row;
  }

  const swatch = element('span', 'swatch');
  swatch.style.backgroundColor = tag.color;

  const colorInput = input('color', 'tag-color', rgbFromHex(tag.color));
  const meaningInput = input('text', 'tag-meaning-input', tag.meaning);
  meaningInput.maxLength = 80;
  const hexInput = input('text', 'tag-hex', tag.color.toUpperCase());
  hexInput.maxLength = 9;
  const alphaRange = input('range', 'tag-alpha', '');
  alphaRange.min = '0';
  alphaRange.max = '255';
  alphaRange.value = String(alphaFromHex(tag.color));
  const alphaLabel = element(
    'span',
    'alpha-label',
    `${Math.round((alphaFromHex(tag.color) / 255) * 100)}%`,
  );

  const syncFromPickers = (): void => {
    const alpha = Number.parseInt(alphaRange.value, 10);
    hexInput.value = composeHex(colorInput.value, alpha);
    swatch.style.backgroundColor = hexInput.value;
    alphaLabel.textContent = `${Math.round((alpha / 255) * 100)}%`;
  };
  colorInput.addEventListener('input', syncFromPickers);
  alphaRange.addEventListener('input', syncFromPickers);
  hexInput.addEventListener('input', () => {
    const normalized = normalizeHex(hexInput.value);
    if (normalized === undefined) {
      return;
    }
    colorInput.value = normalized.slice(0, 7);
    alphaRange.value = String(Number.parseInt(normalized.slice(7, 9), 16));
    swatch.style.backgroundColor = normalized;
    alphaLabel.textContent = `${Math.round(
      (Number.parseInt(normalized.slice(7, 9), 16) / 255) * 100,
    )}%`;
  });

  const apply = (): void => {
    const color = normalizeHex(hexInput.value);
    if (color === undefined) {
      showError('Code Painter: expected a color in #RRGGBBAA format.');
      return;
    }
    post({
      type: 'updateTag',
      perspectiveId: perspective.id,
      tagId: tag.id,
      meaning: meaningInput.value,
      color,
    });
  };

  const applyButton = button('Apply', 'action-button primary', apply);
  const upButton = button('↑', 'icon-button', () => {
    post({
      type: 'moveTag',
      perspectiveId: perspective.id,
      tagId: tag.id,
      direction: 'up',
    });
  });
  upButton.title = 'Move tag up';
  const downButton = button('↓', 'icon-button', () => {
    post({
      type: 'moveTag',
      perspectiveId: perspective.id,
      tagId: tag.id,
      direction: 'down',
    });
  });
  downButton.title = 'Move tag down';
  const deleteButton = button('✕', 'icon-button danger', () => {
    post({
      type: 'deleteTag',
      perspectiveId: perspective.id,
      tagId: tag.id,
    });
  });
  deleteButton.title = 'Delete tag';

  meaningInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      apply();
    }
  });

  row.append(
    upButton,
    downButton,
    colorInput,
    meaningInput,
    hexInput,
    alphaRange,
    alphaLabel,
    applyButton,
    element('span', 'run-count', String(tag.runCount)),
    deleteButton,
  );
  return row;
}

function renderAddTag(
  perspective: PerspectiveEditorPerspectiveState,
): HTMLElement {
  const row = element('div', 'add-tag-row');
  const meaningInput = input('text', 'new-tag-meaning', '');
  meaningInput.placeholder = 'New tag meaning';
  meaningInput.maxLength = 80;
  const colorInput = input('color', 'new-tag-color', '#5CB85C');
  const alphaRange = input('range', 'new-tag-alpha', '');
  alphaRange.min = '0';
  alphaRange.max = '255';
  alphaRange.value = '128';
  const alphaLabel = element('span', 'alpha-label', '50%');
  alphaRange.addEventListener('input', () => {
    const alpha = Number.parseInt(alphaRange.value, 10);
    alphaLabel.textContent = `${Math.round((alpha / 255) * 100)}%`;
  });

  const add = (): void => {
    post({
      type: 'addTag',
      perspectiveId: perspective.id,
      meaning: meaningInput.value,
      color: composeHex(
        colorInput.value,
        Number.parseInt(alphaRange.value, 10),
      ),
    });
  };
  meaningInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      add();
    }
  });

  row.append(
    meaningInput,
    colorInput,
    alphaRange,
    alphaLabel,
    button('Add Tag', 'action-button primary', add),
  );
  return row;
}

function renderOverlaps(
  perspective: PerspectiveEditorPerspectiveState,
): HTMLElement {
  const section = element('div', 'overlap-section');
  section.append(element('h3', 'section-label', 'Allowed overlaps'));

  const list = element('div', 'overlap-list');
  if (perspective.overlaps.length === 0) {
    list.append(element('div', 'empty-note', 'No allowed overlaps.'));
  }
  for (const pair of perspective.overlaps) {
    const row = element('div', 'overlap-row');
    row.append(
      element(
        'span',
        'overlap-label',
        `${tagName(perspective, pair.a)} — ${tagName(perspective, pair.b)}`,
      ),
      button('Remove', 'action-button danger-solid', () => {
        post({
          type: 'removeOverlap',
          perspectiveId: perspective.id,
          a: pair.a,
          b: pair.b,
        });
      }),
    );
    list.append(row);
  }
  section.append(list);

  const editable = perspective.tags.filter((tag) => !tag.isNone);
  if (editable.length >= 2) {
    const builder = element('div', 'overlap-builder');
    const selectA = element('select', 'overlap-select');
    const selectB = element('select', 'overlap-select');
    for (const tag of editable) {
      selectA.append(selectOption(tag.id, tag.meaning));
      selectB.append(selectOption(tag.id, tag.meaning));
    }
    selectB.value = editable[1]!.id;
    builder.append(
      selectA,
      element('span', 'overlap-separator', '↔'),
      selectB,
      button('Allow overlap', 'action-button primary', () => {
        post({
          type: 'addOverlap',
          perspectiveId: perspective.id,
          a: selectA.value,
          b: selectB.value,
        });
      }),
    );
    section.append(builder);
  } else {
    section.append(
      element(
        'div',
        'empty-note',
        'Add at least two tags to allow overlaps.',
      ),
    );
  }

  return section;
}

function renderFileExtensions(
  state: PerspectiveEditorState,
): HTMLElement {
  const section = element('section', 'extensions-section');
  const heading = element('div', 'extensions-heading');
  heading.append(
    element('h2', 'extensions-title', 'File extensions'),
    element(
      'span',
      'extensions-hint',
      'Files with these extensions are eligible for painting.',
    ),
  );
  section.append(heading);

  const list = element('div', 'extension-list');
  if (state.fileExtensions.length === 0) {
    list.append(
      element(
        'div',
        'empty-note',
        'No extensions are allowed, so no files are eligible for painting.',
      ),
    );
  }
  for (const extension of state.fileExtensions) {
    const chip = element('span', 'extension-chip');
    chip.append(element('span', 'extension-label', `.${extension}`));
    const remove = button('✕', 'icon-button danger', () => {
      post({ type: 'removeFileExtension', extension });
    });
    remove.title = `Remove ".${extension}"`;
    chip.append(remove);
    list.append(chip);
  }
  section.append(list);

  const addRow = element('div', 'add-extension-row');
  const extensionInput = input('text', 'new-extension', '');
  extensionInput.placeholder = 'Add extension, e.g. py';
  extensionInput.maxLength = 64;
  const add = (): void => {
    post({ type: 'addFileExtension', extension: extensionInput.value });
  };
  extensionInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      add();
    }
  });
  addRow.append(
    extensionInput,
    button('Add extension', 'action-button primary', add),
  );
  section.append(addRow);
  return section;
}

function renderPerspective(
  perspective: PerspectiveEditorPerspectiveState,
): HTMLElement {
  const card = element('section', 'perspective-card');
  if (perspective.isActive) {
    card.classList.add('active');
  }

  const header = element('div', 'perspective-header');
  if (perspective.isActive) {
    header.append(element('span', 'active-badge', 'Active'));
  }
  const nameInput = input('text', 'perspective-name', perspective.name);
  nameInput.maxLength = 80;
  const rename = (): void => {
    post({
      type: 'renamePerspective',
      perspectiveId: perspective.id,
      name: nameInput.value,
    });
  };
  nameInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      rename();
    }
  });
  header.append(
    nameInput,
    button('Rename', 'action-button', rename),
    button('Delete perspective', 'action-button danger', () => {
      post({ type: 'deletePerspective', perspectiveId: perspective.id });
    }),
  );
  card.append(header);

  const tags = element('div', 'tag-list');
  tags.append(element('h3', 'section-label', 'Tags'));
  for (const tag of perspective.tags) {
    tags.append(renderTagRow(perspective, tag));
  }
  tags.append(renderAddTag(perspective));
  card.append(tags);

  card.append(renderOverlaps(perspective));
  return card;
}

function renderAddPerspective(): HTMLElement {
  const addRow = element('div', 'add-perspective-row');
  const nameInput = input('text', 'new-perspective-name', '');
  nameInput.placeholder = 'New perspective name';
  nameInput.maxLength = 80;
  const add = (): void => {
    post({ type: 'addPerspective', name: nameInput.value });
  };
  nameInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      add();
    }
  });
  addRow.append(
    nameInput,
    button('Create perspective', 'action-button primary', add),
  );
  return addRow;
}

function render(state: PerspectiveEditorState): void {
  clearError();
  app.replaceChildren();

  const header = element('div', 'editor-header');
  header.append(element('h1', 'editor-title', 'Code Painter Settings'));
  app.append(header);

  if (!state.ready) {
    app.append(
      element('div', 'message', state.message ?? 'No project is loaded.'),
    );
    return;
  }

  const body = element('div', 'editor-body');
  body.append(renderFileExtensions(state));
  body.append(renderAddPerspective());
  if (state.perspectives.length === 0) {
    body.append(
      element(
        'div',
        'message',
        'No perspectives yet. Create one to start painting.',
      ),
    );
  }
  for (const perspective of state.perspectives) {
    body.append(renderPerspective(perspective));
  }
  app.append(body);

  const footer = element('div', 'editor-footer');
  footer.append(
    button('Save', 'action-button primary', () => post({ type: 'save' })),
  );
  app.append(footer);
}

window.addEventListener('message', (event: MessageEvent<unknown>) => {
  const message = event.data as HostToPerspectiveEditor | undefined;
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
