import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { formatKeybinding } from '../../shared/keybinding-format';
import type { Logger } from '../../shared/logging';

const COMMAND_ID = 'codepainter.applyTag';
const DEFAULT_KEYBINDING = 'alt+enter';
const CACHE_MS = 5000;

const PRODUCT_FOLDERS: Record<string, string> = {
  'Visual Studio Code': 'Code',
  'Visual Studio Code Insiders': 'Code - Insiders',
  'Code - OSS': 'Code - OSS',
  VSCodium: 'VSCodium',
  Cursor: 'Cursor',
  Windsurf: 'Windsurf',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function stripComments(text: string): string {
  let result = '';
  let inString = false;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    const next = text.charAt(index + 1);

    if (lineComment) {
      if (char === '\n') {
        lineComment = false;
        result += char;
      }
      continue;
    }
    if (blockComment) {
      if (char === '*' && next === '/') {
        blockComment = false;
        index += 1;
      }
      continue;
    }
    if (inString) {
      result += char;
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
      result += char;
      continue;
    }
    if (char === '/' && next === '/') {
      lineComment = true;
      index += 1;
      continue;
    }
    if (char === '/' && next === '*') {
      blockComment = true;
      index += 1;
      continue;
    }
    result += char;
  }

  return result;
}

function stripTrailingCommas(text: string): string {
  let result = '';
  let inString = false;
  let escaped = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);

    if (inString) {
      result += char;
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
      result += char;
      continue;
    }
    if (char === ',') {
      let lookahead = index + 1;
      while (
        lookahead < text.length &&
        /\s/u.test(text.charAt(lookahead))
      ) {
        lookahead += 1;
      }
      if (text.charAt(lookahead) === '}' || text.charAt(lookahead) === ']') {
        continue;
      }
    }
    result += char;
  }

  return result;
}

function parseJsonc(text: string): unknown {
  const cleaned = stripTrailingCommas(stripComments(text)).replace(
    /^\uFEFF/u,
    '',
  );
  return JSON.parse(cleaned) as unknown;
}

function readProductNameShort(): string | undefined {
  try {
    const raw = fs.readFileSync(
      path.join(vscode.env.appRoot, 'product.json'),
      'utf8',
    );
    const product = JSON.parse(raw) as { nameShort?: unknown };
    return typeof product.nameShort === 'string'
      ? product.nameShort
      : undefined;
  } catch {
    return undefined;
  }
}

function readUserDataDirArgument(): string | undefined {
  const args = process.argv;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--user-data-dir') {
      const value = args[index + 1];
      return typeof value === 'string' && value.length > 0
        ? value
        : undefined;
    }
    if (arg?.startsWith('--user-data-dir=')) {
      const value = arg.slice('--user-data-dir='.length);
      return value.length > 0 ? value : undefined;
    }
  }
  return undefined;
}

function configRoots(): string[] {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA;
    return [
      appData !== undefined && appData.length > 0
        ? appData
        : path.join(os.homedir(), 'AppData', 'Roaming'),
    ];
  }
  if (process.platform === 'darwin') {
    return [path.join(os.homedir(), 'Library', 'Application Support')];
  }
  const configHome = process.env.XDG_CONFIG_HOME;
  return [
    configHome !== undefined && configHome.length > 0
      ? configHome
      : path.join(os.homedir(), '.config'),
  ];
}

function productFolderNames(): string[] {
  const names = new Set<string>();
  const shortName = readProductNameShort();
  if (shortName !== undefined && shortName.length > 0) {
    names.add(shortName);
  }
  const appName = vscode.env.appName;
  const mapped = PRODUCT_FOLDERS[appName];
  if (mapped !== undefined) {
    names.add(mapped);
  }
  if (appName.length > 0) {
    names.add(appName);
  }
  return [...names];
}

function findKeybindingsFile(): string | undefined {
  if (vscode.env.remoteName !== undefined) {
    // User keybindings live on the client; a remote extension host cannot read them.
    return undefined;
  }

  const candidates: string[] = [];
  const explicit = readUserDataDirArgument();
  if (explicit !== undefined) {
    candidates.push(path.join(explicit, 'User', 'keybindings.json'));
  }
  for (const root of configRoots()) {
    for (const folder of productFolderNames()) {
      candidates.push(path.join(root, folder, 'User', 'keybindings.json'));
    }
  }

  const appRoot = vscode.env.appRoot;
  candidates.push(
    path.join(
      appRoot,
      '..',
      '..',
      'data',
      'user-data',
      'User',
      'keybindings.json',
    ),
  );
  candidates.push(
    path.join(appRoot, '..', '..', 'data', 'User', 'keybindings.json'),
  );

  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // Try the next candidate.
    }
  }
  return undefined;
}

/**
 * Resolves the user-visible label for the apply-tag keybinding. VS Code has no
 * public keybinding lookup API, so user overrides are read from the platform's
 * keybindings.json; the packaged default is used when no override is found.
 */
export class KeybindingLabelService {
  private cachedAt = 0;
  private cachedLabel: string | undefined;

  constructor(private readonly logger: Logger) {}

  getApplyTagLabel(): string | undefined {
    const now = Date.now();
    if (now - this.cachedAt < CACHE_MS) {
      return this.cachedLabel;
    }

    this.cachedAt = now;
    this.cachedLabel = this.resolve();
    return this.cachedLabel;
  }

  private resolve(): string | undefined {
    const override = this.readOverride();
    if (override === null) {
      return undefined;
    }
    return formatKeybinding(override ?? DEFAULT_KEYBINDING);
  }

  /** `undefined` means no override; `null` means the binding was removed. */
  private readOverride(): string | null | undefined {
    const file = findKeybindingsFile();
    if (file === undefined) {
      return undefined;
    }

    let content: string;
    try {
      content = fs.readFileSync(file, 'utf8');
    } catch (error) {
      this.logger.warn(
        `Could not read keybindings.json for the paint shortcut: ${String(error)}`,
      );
      return undefined;
    }

    let entries: unknown;
    try {
      entries = parseJsonc(content);
    } catch (error) {
      this.logger.warn(
        `Could not parse keybindings.json for the paint shortcut: ${String(error)}`,
      );
      return undefined;
    }
    if (!Array.isArray(entries)) {
      return undefined;
    }

    let resolved: string | null | undefined;
    for (const entry of entries) {
      if (!isRecord(entry)) {
        continue;
      }
      if (entry.command === `-${COMMAND_ID}`) {
        resolved = null;
        continue;
      }
      if (entry.command !== COMMAND_ID) {
        continue;
      }

      const platformKey =
        process.platform === 'win32'
          ? entry.win
          : process.platform === 'darwin'
            ? entry.mac
            : entry.linux;
      const key =
        typeof platformKey === 'string'
          ? platformKey
          : typeof entry.key === 'string'
            ? entry.key
            : undefined;
      if (key === undefined) {
        continue;
      }
      resolved = key.trim().length === 0 ? null : key;
    }

    return resolved;
  }
}
