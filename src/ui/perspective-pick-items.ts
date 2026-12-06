import type { Perspective } from '../core/types';

export interface PerspectivePickItem {
  label: string;
  description?: string;
  perspectiveId: string | undefined;
}

/**
 * Build the Switch Perspective quick-pick items in the same order as the
 * palette dropdown: None first, then perspectives in project order.
 */
export function buildPerspectivePickItems(
  perspectives: readonly Perspective[],
  activeId: string | undefined,
): PerspectivePickItem[] {
  const items: PerspectivePickItem[] = [
    {
      label: 'None',
      description: activeId === undefined ? 'Active' : undefined,
      perspectiveId: undefined,
    },
  ];

  for (const perspective of perspectives) {
    items.push({
      label: perspective.name,
      description: perspective.id === activeId ? 'Active' : undefined,
      perspectiveId: perspective.id,
    });
  }

  return items;
}
