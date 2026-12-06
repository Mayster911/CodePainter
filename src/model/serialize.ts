import { stringify } from 'yaml';
import {
  NONE_TAG,
  type Project,
  type StoredRun,
  type Tag,
} from '../core/types';
import type {
  RawPerspective,
  RawProject,
  RawRun,
  RawTag,
} from './schema';

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareRuns(a: StoredRun, b: StoredRun): number {
  return (
    a.start.line - b.start.line ||
    a.start.column - b.start.column ||
    compareStrings(a.tagId, b.tagId) ||
    a.end.line - b.end.line ||
    a.end.column - b.end.column
  );
}

function toRawRun(run: StoredRun): RawRun {
  return {
    tag: run.tagId,
    start: { line: run.start.line, column: run.start.column },
    end: { line: run.end.line, column: run.end.column },
  };
}

function toRawTag(tag: Tag): RawTag {
  return {
    id: tag.id,
    meaning: tag.meaning,
    color: tag.color,
  };
}

function toRawPerspective(
  perspective: Project['perspectives'][number],
): RawPerspective {
  const files: RawPerspective['files'] = {};
  const paths = [...perspective.files.keys()].sort(compareStrings);
  for (const path of paths) {
    const runs = perspective.files.get(path) ?? [];
    if (runs.length === 0) {
      continue;
    }
    files[path] = {
      runs: [...runs].sort(compareRuns).map(toRawRun),
    };
  }

  return {
    id: perspective.id,
    name: perspective.name,
    // `none` is a static extension-owned tag and is never written to YAML.
    tags: perspective.tags
      .filter((tag) => tag.id.toLowerCase() !== NONE_TAG.id)
      .map(toRawTag),
    'allowed-tag-overlaps': perspective.allowedTagOverlaps.map((pair) => [
      pair.a,
      pair.b,
    ]),
    files,
  };
}

/** Convert the in-memory project to the deterministic plain YAML shape. */
export function projectToRaw(project: Project): RawProject {
  return {
    version: 1,
    'file-extensions': [...project.fileExtensions],
    perspectives: project.perspectives.map(toRawPerspective),
  };
}

/** Serialize a project deterministically. */
export function serializeProject(project: Project): string {
  return stringify(projectToRaw(project), {
    indent: 2,
    lineWidth: 0,
    aliasDuplicateObjects: false,
  });
}
