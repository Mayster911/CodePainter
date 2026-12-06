/** A semantic problem in an otherwise well-formed project document. */
export class ProjectError extends Error {
  override readonly name = 'ProjectError';

  constructor(
    message: string,
    readonly context?: {
      perspectiveId?: string;
      perspectiveName?: string;
      file?: string;
      range?: string;
    },
  ) {
    super(message);
  }
}

/** A syntax or schema problem while reading codepainter.yaml. */
export class ConfigParseError extends Error {
  override readonly name = 'ConfigParseError';

  constructor(
    message: string,
    readonly line?: number,
    readonly column?: number,
  ) {
    super(message);
  }
}

/** The YAML file is open with unsaved edits, so writing is unsafe. */
export class ConfigConflictError extends Error {
  override readonly name = 'ConfigConflictError';

  constructor() {
    super(
      'codepainter.yaml is open with unsaved changes. Save or revert it before saving Code Painter data.',
    );
  }
}
