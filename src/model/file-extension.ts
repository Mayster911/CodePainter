/** Stored extension form: lowercase, no leading dot, schema-compatible. */
const FILE_EXTENSION_PATTERN = /^[a-z0-9][a-z0-9+_-]*$/;

const MAX_FILE_EXTENSION_LENGTH = 64;

/**
 * Normalize user input to the stored extension form. A single leading dot and
 * uppercase letters are accepted for convenience; anything the YAML schema
 * would reject raises a user-facing error.
 */
export function normalizeFileExtension(value: string): string {
  const trimmed = value.trim().toLowerCase();
  const extension = trimmed.startsWith('.') ? trimmed.slice(1) : trimmed;
  if (
    extension.length < 1 ||
    extension.length > MAX_FILE_EXTENSION_LENGTH ||
    !FILE_EXTENSION_PATTERN.test(extension)
  ) {
    throw new Error(
      'Code Painter: file extensions must use lowercase letters, digits, "+", "-", or "_" without a leading dot, for example "ts" or "py".',
    );
  }
  return extension;
}
