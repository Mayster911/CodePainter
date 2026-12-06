const KEY_NAMES: Record<string, string> = {
  enter: 'Enter',
  return: 'Enter',
  esc: 'Esc',
  escape: 'Esc',
  space: 'Space',
  tab: 'Tab',
  backspace: 'Backspace',
  delete: 'Delete',
  insert: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
};

function metaLabel(): string {
  if (process.platform === 'darwin') {
    return 'Cmd';
  }
  if (process.platform === 'win32') {
    return 'Win';
  }
  return 'Super';
}

function formatKeyName(token: string): string {
  const known = KEY_NAMES[token];
  if (known !== undefined) {
    return known;
  }
  if (/^f\d{1,2}$/u.test(token)) {
    return token.toUpperCase();
  }
  if (token.length === 1) {
    return token.toUpperCase();
  }
  return token.charAt(0).toUpperCase() + token.slice(1);
}

function formatChord(chord: string): string {
  const modifiers = new Set<string>();
  const keys: string[] = [];

  for (const part of chord.split('+')) {
    const token = part.trim().toLowerCase();
    if (token.length === 0) {
      continue;
    }
    switch (token) {
      case 'ctrl':
      case 'control':
        modifiers.add('Ctrl');
        break;
      case 'shift':
        modifiers.add('Shift');
        break;
      case 'alt':
      case 'option':
        modifiers.add('Alt');
        break;
      case 'cmd':
      case 'meta':
      case 'super':
      case 'win':
        modifiers.add(metaLabel());
        break;
      default:
        keys.push(formatKeyName(token));
        break;
    }
  }

  const ordered = ['Ctrl', 'Shift', 'Alt', metaLabel()].filter((modifier) =>
    modifiers.has(modifier),
  );
  return [...ordered, ...keys].join('+');
}

/** Format a VS Code keybinding string such as `alt+enter` for display. */
export function formatKeybinding(value: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  return trimmed
    .split(/\s+/u)
    .map((chord) => formatChord(chord))
    .join(' ');
}
