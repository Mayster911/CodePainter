import { ConfigParseError } from './errors';

/**
 * Apply the version switch. v1 is the only version in this release, so this
 * currently only validates the version and rejects future documents.
 */
export function migrate(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ConfigParseError(
      'Expected a YAML mapping at the top level of codepainter.yaml.',
    );
  }

  const version = (value as Record<string, unknown>).version;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    throw new ConfigParseError(
      'Missing or invalid "version" field; expected version 1.',
    );
  }

  if (version > 1) {
    throw new ConfigParseError(
      `This codepainter.yaml was created by a newer version (${version}); this extension supports version 1.`,
    );
  }

  if (version !== 1) {
    throw new ConfigParseError(
      `Unsupported codepainter.yaml version ${version}; expected version 1.`,
    );
  }

  return value;
}
