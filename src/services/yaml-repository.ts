import { parseDocument } from 'yaml';
import * as vscode from 'vscode';
import type { Project } from '../core/types';
import { CONFIG_FILE_NAME } from '../shared/constants';
import type { Logger } from '../shared/logging';
import {
  ConfigConflictError,
  ConfigParseError,
  ProjectError,
} from '../model/errors';
import { migrate } from '../model/migrate';
import { normalizeProject } from '../model/normalize';
import {
  formatSchemaError,
  RawProjectSchema,
} from '../model/schema';
import { serializeProject } from '../model/serialize';
import { isCaseInsensitivePlatform } from './path-eligibility';

export interface LoadedProject {
  project: Project;
  changed: boolean;
}

export function configUriFor(root: vscode.Uri): vscode.Uri {
  return vscode.Uri.joinPath(root, CONFIG_FILE_NAME);
}

export function isCaseInsensitiveFileSystem(): boolean {
  return isCaseInsensitivePlatform();
}

function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new ConfigParseError('codepainter.yaml is not valid UTF-8.');
  }
}

function encodeUtf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function yamlErrorToParseError(error: unknown): ConfigParseError {
  if (typeof error === 'object' && error !== null) {
    const candidate = error as {
      message?: unknown;
      linePos?: Array<{ line?: unknown; col?: unknown }>;
    };
    const message =
      typeof candidate.message === 'string'
        ? candidate.message
        : 'Invalid YAML.';
    const position = candidate.linePos?.[0];
    const line = typeof position?.line === 'number' ? position.line : undefined;
    const column =
      typeof position?.col === 'number' ? position.col : undefined;
    return new ConfigParseError(message, line, column);
  }
  return new ConfigParseError(String(error));
}

function findOpenDocument(uri: vscode.Uri): vscode.TextDocument | undefined {
  return vscode.workspace.textDocuments.find(
    (document) => document.uri.toString() === uri.toString(),
  );
}

/** Read, validate, normalize, and write the root codepainter.yaml. */
export class YamlRepository {
  private readonly lastReadText = new Map<string, string>();

  constructor(private readonly logger: Logger) {}

  configUri(root: vscode.Uri): vscode.Uri {
    return configUriFor(root);
  }

  /** The exact text of the file as of the last successful read or write. */
  getLastReadText(root: vscode.Uri): string | undefined {
    return this.lastReadText.get(this.configUri(root).toString());
  }

  /** Forget the last read state, for example after the file was deleted. */
  forget(root: vscode.Uri): void {
    this.lastReadText.delete(this.configUri(root).toString());
  }

  /** Read the config text without parsing it, or null when it is missing. */
  async readText(root: vscode.Uri): Promise<string | null> {
    try {
      const bytes = await vscode.workspace.fs.readFile(this.configUri(root));
      return decodeUtf8(bytes);
    } catch {
      return null;
    }
  }

  async exists(root: vscode.Uri): Promise<boolean> {
    try {
      await vscode.workspace.fs.stat(this.configUri(root));
      return true;
    } catch {
      return false;
    }
  }

  async load(root: vscode.Uri): Promise<LoadedProject> {
    const uri = this.configUri(root);
    const bytes = await vscode.workspace.fs.readFile(uri);
    const text = decodeUtf8(bytes);
    this.lastReadText.set(uri.toString(), text);

    const document = parseDocument(text, {
      prettyErrors: true,
      strict: true,
    });
    if (document.errors.length > 0) {
      throw yamlErrorToParseError(document.errors[0]);
    }

    let value: unknown;
    try {
      value = document.toJS({ maxAliasCount: 100 });
    } catch (error) {
      throw yamlErrorToParseError(error);
    }

    const migrated = migrate(value);
    const parsed = RawProjectSchema.safeParse(migrated);
    if (!parsed.success) {
      throw new ConfigParseError(formatSchemaError(parsed.error));
    }

    const normalized = normalizeProject(parsed.data, {
      caseInsensitivePaths: isCaseInsensitiveFileSystem(),
    });
    return normalized;
  }

  serialize(project: Project): string {
    return serializeProject(project);
  }

  async write(root: vscode.Uri, project: Project): Promise<void> {
    const uri = this.configUri(root);
    const text = serializeProject(project);
    const open = findOpenDocument(uri);

    if (open !== undefined) {
      if (open.isDirty) {
        throw new ConfigConflictError();
      }
      if (open.getText() === text) {
        this.lastReadText.set(uri.toString(), text);
        return;
      }

      const edit = new vscode.WorkspaceEdit();
      edit.replace(
        uri,
        new vscode.Range(open.positionAt(0), open.positionAt(open.getText().length)),
        text,
      );
      const applied = await vscode.workspace.applyEdit(edit);
      if (!applied) {
        throw new Error('Could not update the open codepainter.yaml document.');
      }
      const saved = await open.save();
      if (!saved) {
        throw new Error('Could not save codepainter.yaml.');
      }
      this.lastReadText.set(uri.toString(), text);
      return;
    }

    const temporary = uri.with({
      path: `${uri.path}.tmp-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    });
    try {
      await vscode.workspace.fs.writeFile(temporary, encodeUtf8(text));
      await vscode.workspace.fs.rename(temporary, uri, { overwrite: true });
      this.lastReadText.set(uri.toString(), text);
    } catch (error) {
      try {
        await vscode.workspace.fs.delete(temporary);
      } catch {
        // The temporary file may never have been created.
      }
      this.logger.warn(
        `Atomic write of codepainter.yaml failed; falling back to a direct write: ${String(error)}`,
      );
      await vscode.workspace.fs.writeFile(uri, encodeUtf8(text));
      this.lastReadText.set(uri.toString(), text);
    }
  }

  /** Wrap a load failure in the same shape used by the invalid-config state. */
  static describeError(error: unknown): {
    message: string;
    line?: number;
  } {
    if (error instanceof ConfigParseError) {
      return { message: error.message, line: error.line };
    }
    if (error instanceof ProjectError) {
      return { message: error.message };
    }
    if (error instanceof Error) {
      return { message: error.message };
    }
    return { message: String(error) };
  }
}
