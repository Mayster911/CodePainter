import { describe, expect, it } from 'vitest';
import {
  extensionOf,
  hasEligibleExtension,
  isConfigRelativePath,
  isRelativePathEligible,
  relativePathWithinRoot,
} from '../../src/services/path-eligibility';

describe('relativePathWithinRoot', () => {
  it('returns a relative path inside the root', () => {
    expect(relativePathWithinRoot('/repo', '/repo/src/a.ts')).toBe('src/a.ts');
    expect(relativePathWithinRoot('/repo/', '/repo/src/a.ts')).toBe('src/a.ts');
  });

  it('rejects the root itself, outside paths, and dot segments', () => {
    expect(relativePathWithinRoot('/repo', '/repo')).toBeNull();
    expect(relativePathWithinRoot('/repo', '/other/a.ts')).toBeNull();
    expect(relativePathWithinRoot('/repo', '/repo/../a.ts')).toBeNull();
    expect(relativePathWithinRoot('/repo', '/repo/./a.ts')).toBeNull();
    expect(relativePathWithinRoot('/repo', '/repo/a//b.ts')).toBeNull();
  });

  it('can match the root case-insensitively', () => {
    expect(
      relativePathWithinRoot('/D:/Repo', '/d:/repo/src/a.ts', true),
    ).toBe('src/a.ts');
    expect(
      relativePathWithinRoot('/D:/Repo', '/d:/other/a.ts', true),
    ).toBeNull();
    expect(
      relativePathWithinRoot('/D:/Repo', '/d:/repo/src/a.ts', false),
    ).toBeNull();
  });
});

describe('extensionOf', () => {
  it('lowercases the final extension', () => {
    expect(extensionOf('src/a.TS')).toBe('ts');
    expect(extensionOf('a.tar.gz')).toBe('gz');
    expect(extensionOf('src/component.tsx')).toBe('tsx');
  });

  it('returns null when there is no usable extension', () => {
    expect(extensionOf('README')).toBeNull();
    expect(extensionOf('.gitignore')).toBeNull();
    expect(extensionOf('src/a.')).toBeNull();
  });
});

describe('hasEligibleExtension', () => {
  it('matches case-insensitively against a lowercase list', () => {
    expect(hasEligibleExtension('src/FOO.TS', ['ts'])).toBe(true);
    expect(hasEligibleExtension('src/a.tsx', ['ts'])).toBe(false);
    expect(hasEligibleExtension('src/a.ts', [])).toBe(false);
  });
});

describe('isRelativePathEligible', () => {
  it('excludes the root config and checks the extension', () => {
    expect(isRelativePathEligible('src/a.ts', ['ts'], 'codepainter.yaml')).toBe(
      true,
    );
    expect(
      isRelativePathEligible('codepainter.yaml', ['yaml'], 'codepainter.yaml'),
    ).toBe(false);
    expect(isRelativePathEligible('src/a.txt', ['ts'], 'codepainter.yaml')).toBe(
      false,
    );
  });

  it('recognizes the config by its exact relative path', () => {
    expect(isConfigRelativePath('codepainter.yaml', 'codepainter.yaml')).toBe(
      true,
    );
    expect(isConfigRelativePath('src/codepainter.yaml', 'codepainter.yaml')).toBe(
      false,
    );
  });
});
