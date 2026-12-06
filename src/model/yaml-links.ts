import {
  isMap,
  isScalar,
  isSeq,
  parseDocument,
  type Node,
  type Pair,
} from 'yaml';
import type { Position } from '../core/types';
import { normalizeRelativePath } from './normalize';

export interface YamlFileLink {
  kind: 'file';
  path: string;
  /** Inclusive character offsets in the YAML document. */
  start: number;
  end: number;
}

export interface YamlRunLink {
  kind: 'run';
  path: string;
  start: number;
  end: number;
  runStart: Position;
  runEnd: Position;
}

export type YamlLink = YamlFileLink | YamlRunLink;

function nodeOffsets(node: Node | null | undefined): [number, number] | undefined {
  const range = node?.range;
  if (range === undefined || range === null) {
    return undefined;
  }
  return [range[0], range[2]];
}

function readPosition(node: Node | null | undefined): Position | undefined {
  if (!isMap(node)) {
    return undefined;
  }
  const line = node.get('line', true);
  const column = node.get('column', true);
  if (
    isScalar(line) &&
    typeof line.value === 'number' &&
    isScalar(column) &&
    typeof column.value === 'number' &&
    Number.isInteger(line.value) &&
    Number.isInteger(column.value)
  ) {
    return { line: line.value, column: column.value };
  }
  return undefined;
}

function findPair(
  map: { items: Pair<unknown, unknown>[] },
  key: string,
): Pair<unknown, unknown> | undefined {
  return map.items.find(
    (pair) => isScalar(pair.key) && pair.key.value === key,
  );
}

function collectRuns(
  fileValue: unknown,
  path: string,
  links: YamlLink[],
): void {
  if (!isMap(fileValue)) {
    return;
  }
  const runs = fileValue.get('runs');
  if (!isSeq(runs)) {
    return;
  }

  for (const item of runs.items) {
    if (!isMap(item)) {
      continue;
    }
    const startPair = findPair(item, 'start');
    const endPair = findPair(item, 'end');
    if (startPair === undefined || endPair === undefined) {
      continue;
    }
    const runStart = readPosition(startPair.value as Node | null);
    const runEnd = readPosition(endPair.value as Node | null);
    if (runStart === undefined || runEnd === undefined) {
      continue;
    }
    const startOffsets = nodeOffsets(
      isScalar(startPair.key) ? startPair.key : startPair.value as Node | null,
    );
    const endOffsets = nodeOffsets(endPair.value as Node | null);
    if (startOffsets === undefined || endOffsets === undefined) {
      continue;
    }
    links.push({
      kind: 'run',
      path,
      start: startOffsets[0],
      end: endOffsets[1],
      runStart,
      runEnd,
    });
  }
}

/**
 * Extract clickable file-path and run-block ranges from a root config.
 * Syntax errors, invalid shapes, and missing ranges produce no links.
 */
export function buildYamlLinks(text: string): YamlLink[] {
  let document;
  try {
    document = parseDocument(text);
  } catch {
    return [];
  }
  if (document.errors.length > 0) {
    return [];
  }

  const root = document.contents;
  if (!isMap(root)) {
    return [];
  }
  const perspectives = root.get('perspectives');
  if (!isSeq(perspectives)) {
    return [];
  }

  const links: YamlLink[] = [];
  for (const perspective of perspectives.items) {
    if (!isMap(perspective)) {
      continue;
    }
    const files = perspective.get('files');
    if (!isMap(files)) {
      continue;
    }

    for (const pair of files.items) {
      if (!isScalar(pair.key) || typeof pair.key.value !== 'string') {
        continue;
      }
      const path = pair.key.value;
      if (path.length === 0) {
        continue;
      }
      let normalizedPath: string;
      try {
        normalizedPath = normalizeRelativePath(path);
      } catch {
        continue;
      }
      const keyOffsets = nodeOffsets(pair.key);
      if (keyOffsets === undefined) {
        continue;
      }
      links.push({
        kind: 'file',
        path: normalizedPath,
        start: keyOffsets[0],
        end: keyOffsets[1],
      });
      collectRuns(pair.value, normalizedPath, links);
    }
  }

  return links;
}
