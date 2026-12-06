import { describe, expect, it } from 'vitest';
import { formatKeybinding } from '../../src/shared/keybinding-format';

describe('formatKeybinding', () => {
  it('formats the default paint shortcut', () => {
    expect(formatKeybinding('alt+enter')).toBe('Alt+Enter');
  });

  it('normalizes modifier order and key names', () => {
    expect(formatKeybinding('shift+ctrl+z')).toBe('Ctrl+Shift+Z');
    expect(formatKeybinding('option+escape')).toBe('Alt+Esc');
    expect(formatKeybinding('f5')).toBe('F5');
    expect(formatKeybinding('ctrl+k ctrl+enter')).toBe(
      'Ctrl+K Ctrl+Enter',
    );
  });

  it('returns nothing for an empty binding', () => {
    expect(formatKeybinding('   ')).toBeUndefined();
  });
});
