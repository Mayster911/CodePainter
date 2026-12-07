import type {
  FindRunsResultState,
  FindRunsState,
  HostToFindRuns,
} from '../../shared/messages';

declare function acquireVsCodeApi(): {
  postMessage(message: unknown): void;
};

const appElement = document.getElementById('app');
const errorBanner = document.getElementById('error-banner');

if (appElement === null) {
  throw new Error('Code Painter find-runs root is missing.');
}

const app = appElement;
const vscode = acquireVsCodeApi();
let lastRevision = -1;
let currentState: FindRunsState | undefined;
let query = '';
let resultsContainer: HTMLElement | undefined;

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

function matchesQuery(
  result: FindRunsResultState,
  value: string,
): boolean {
  if (value.length === 0) {
    return true;
  }
  const haystack = [
    result.path,
    result.label,
    result.tagMeaning,
    result.preview ?? '',
  ]
    .join(' ')
    .toLowerCase();
  return haystack.includes(value);
}

function renderResults(): void {
  if (resultsContainer === undefined) {
    return;
  }
  resultsContainer.replaceChildren();

  const state = currentState;
  if (state === undefined || !state.ready) {
    return;
  }

  if (state.loading) {
    resultsContainer.append(
      element('div', 'empty-note', 'Scanning eligible files…'),
    );
    return;
  }

  const needle = query.trim().toLowerCase();
  const visible = state.results.filter((result) =>
    matchesQuery(result, needle),
  );

  if (visible.length === 0) {
    resultsContainer.append(
      element(
        'div',
        'empty-note',
        needle.length > 0
          ? 'No runs match the filter.'
          : 'No runs match the selected tag.',
      ),
    );
    return;
  }

  const list = element('div', 'result-list');
  for (const result of visible) {
    const row = element('button', 'result-row');
    row.type = 'button';

    const swatch = element('span', 'swatch');
    if (result.tagId === null) {
      swatch.classList.add('none-swatch');
    } else {
      swatch.style.backgroundColor = result.color ?? 'transparent';
    }

    const content = element('div', 'result-content');
    const title = element('div', 'result-title');
    title.append(
      element('span', 'result-tag', result.tagMeaning),
      element('span', 'result-path', result.path),
      element('span', 'result-range', result.label),
    );
    content.append(title);
    if (result.preview !== undefined && result.preview.length > 0) {
      content.append(element('div', 'result-preview', result.preview));
    }

    row.append(swatch, content);
    row.addEventListener('click', () => {
      post({ type: 'reveal', id: result.id });
    });
    list.append(row);
  }
  resultsContainer.append(list);

  if (state.truncated) {
    resultsContainer.append(
      element(
        'div',
        'empty-note',
        'Showing the first 2000 results. Narrow the tag filter to see more.',
      ),
    );
  }
}

function render(state: FindRunsState): void {
  clearError();
  currentState = state;
  app.replaceChildren();
  resultsContainer = undefined;

  const header = element('div', 'find-runs-header');
  header.append(element('h1', 'find-runs-title', 'Find Runs'));
  if (state.perspectiveName !== undefined) {
    header.append(
      element('div', 'find-runs-perspective', state.perspectiveName),
    );
  }
  app.append(header);

  if (!state.ready) {
    app.append(
      element('div', 'message', state.message ?? 'No project is loaded.'),
    );
    return;
  }

  const controls = element('div', 'find-runs-controls');
  const filterRow = element('div', 'control-row');
  filterRow.append(element('label', 'control-label', 'Tag'));
  const select = element('select', 'filter-select');
  const allOption = element('option');
  allOption.value = 'all';
  allOption.textContent = 'All tags';
  select.append(allOption);
  const noneOption = element('option');
  noneOption.value = 'none';
  noneOption.textContent = 'No Tag';
  select.append(noneOption);
  for (const tag of state.tags) {
    const option = element('option');
    option.value = tag.id;
    option.textContent = `${tag.meaning} (${tag.runCount})`;
    select.append(option);
  }
  select.value = state.filter;
  select.addEventListener('change', () => {
    query = '';
    post({ type: 'setFilter', filter: select.value });
  });
  filterRow.append(select);
  controls.append(filterRow);

  const searchRow = element('div', 'control-row');
  searchRow.append(element('label', 'control-label', 'Filter'));
  const search = element('input', 'search-input');
  search.type = 'search';
  search.placeholder = 'Filter results…';
  search.value = query;
  search.addEventListener('input', () => {
    query = search.value;
    renderResults();
  });
  searchRow.append(search);
  controls.append(searchRow);

  const actions = element('div', 'control-actions');
  actions.append(
    button('Refresh', 'action-button', () => post({ type: 'refresh' })),
  );
  controls.append(actions);

  app.append(controls);

  resultsContainer = element('div', 'results-container');
  app.append(resultsContainer);
  renderResults();
}

window.addEventListener('message', (event: MessageEvent<unknown>) => {
  const message = event.data as HostToFindRuns | undefined;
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
