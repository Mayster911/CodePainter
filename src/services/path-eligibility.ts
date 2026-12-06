/** Whether the platform's default file system is case-insensitive. */
export function isCaseInsensitivePlatform(): boolean {
  return process.platform === 'win32' || process.platform === 'darwin';
}

/**
 * Return the path of `uriPath` relative to `rootPath`, or null if outside.
 * Pass `caseInsensitive` on Windows and macOS, where a URI may spell the same
 * root with a different drive-letter case.
 */
export function relativePathWithinRoot(
  rootPath: string,
  uriPath: string,
  caseInsensitive = false,
): string | null {
  const root = rootPath.endsWith('/') ? rootPath : `${rootPath}/`;
  if (caseInsensitive) {
    if (uriPath.length < root.length) {
      return null;
    }
    if (
      uriPath.slice(0, root.length).toLowerCase() !== root.toLowerCase()
    ) {
      return null;
    }
  } else if (!uriPath.startsWith(root)) {
    return null;
  }
  const relative = uriPath.slice(root.length);
  if (relative.length === 0) {
    return null;
  }
  if (
    relative
      .split('/')
      .some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    return null;
  }
  return relative;
}

/** Lowercase extension after the final dot, or null when there is none. */
export function extensionOf(path: string): string | null {
  const slash = path.lastIndexOf('/');
  const name = slash >= 0 ? path.slice(slash + 1) : path;
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) {
    return null;
  }
  return name.slice(dot + 1).toLowerCase();
}

/** Whether the relative path has one of the allowed lowercase extensions. */
export function hasEligibleExtension(
  relativePath: string,
  extensions: readonly string[],
): boolean {
  const extension = extensionOf(relativePath);
  return extension !== null && extensions.includes(extension);
}

/** Whether the relative path is the root config file. */
export function isConfigRelativePath(
  relativePath: string,
  configFileName: string,
): boolean {
  return relativePath === configFileName;
}

/** Full eligibility check for a path already known to be inside the root. */
export function isRelativePathEligible(
  relativePath: string,
  extensions: readonly string[],
  configFileName: string,
): boolean {
  return (
    !isConfigRelativePath(relativePath, configFileName) &&
    hasEligibleExtension(relativePath, extensions)
  );
}
