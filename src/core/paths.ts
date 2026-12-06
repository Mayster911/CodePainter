/**
 * Find the key in `files` that matches `path`, optionally ignoring case. The
 * exact key wins so a case-sensitive lookup never changes behaviour.
 */
export function findPathKey<T>(
  files: ReadonlyMap<string, T>,
  path: string,
  caseInsensitive: boolean,
): string | undefined {
  if (files.has(path)) {
    return path;
  }
  if (!caseInsensitive) {
    return undefined;
  }
  const lower = path.toLowerCase();
  for (const key of files.keys()) {
    if (key.toLowerCase() === lower) {
      return key;
    }
  }
  return undefined;
}
