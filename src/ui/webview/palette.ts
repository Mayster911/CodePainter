declare function acquireVsCodeApi(): {
  postMessage(message: unknown): void;
};

interface StatusMessage {
  type: 'status';
  title: string;
  detail?: string;
}

const title = document.getElementById('status-title');
const detail = document.getElementById('status-detail');
const vscode = acquireVsCodeApi();

window.addEventListener('message', (event: MessageEvent<unknown>) => {
  const message = event.data as StatusMessage | undefined;
  if (message?.type !== 'status') {
    return;
  }
  if (title !== null) {
    title.textContent = message.title;
  }
  if (detail !== null) {
    detail.textContent = message.detail ?? '';
  }
});

const root = document.getElementById('root');
if (root) {
  root.dataset.ready = 'true';
}

vscode.postMessage({ type: 'ready' });

export {};
