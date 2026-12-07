import type { Tag } from '../core/types';

/** Select a tag by its zero-based position in the perspective tag list. */
export function tagByIndex(
  tags: readonly Tag[],
  index: number,
): Tag | undefined {
  if (!Number.isInteger(index) || index < 0 || index >= tags.length) {
    return undefined;
  }
  return tags[index];
}

/**
 * Cycle through tags in perspective order, wrapping at both ends. With no
 * current tag, forward starts at the first tag and backward at the last.
 */
export function cycleTag(
  tags: readonly Tag[],
  activeTagId: string | undefined,
  direction: 1 | -1,
): Tag | undefined {
  if (tags.length === 0) {
    return undefined;
  }

  const current =
    activeTagId === undefined
      ? -1
      : tags.findIndex((tag) => tag.id === activeTagId);
  if (current < 0) {
    return direction > 0 ? tags[0] : tags[tags.length - 1];
  }

  const next = (current + direction + tags.length) % tags.length;
  return tags[next];
}
