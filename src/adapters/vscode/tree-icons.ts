import * as vscode from 'vscode';
import type { Tag } from '../../core/types';

const DEFAULT_SIZE = 14;

/**
 * Build a small colored-circle SVG data URI for a tag. Used by native tree
 * views where a data URI renders as a theme-independent icon.
 */
export function tagIconDataUri(tag: Tag, size = DEFAULT_SIZE): string {
  const radius = Math.max(1, size / 2 - 1);
  const center = size / 2;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" ` +
    `viewBox="0 0 ${size} ${size}">` +
    `<circle cx="${center}" cy="${center}" r="${radius}" ` +
    `fill="${tag.color}" stroke="#00000033" stroke-width="1"/>` +
    `</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

/** Convenience wrapper for `TreeItem.iconPath`. */
export function tagIconUri(tag: Tag, size = DEFAULT_SIZE): vscode.Uri {
  return vscode.Uri.parse(tagIconDataUri(tag, size));
}
