import type { Group } from './store'

import { groupTreeOrder } from './store'

export type GroupMenuDescendant = {
  group: Group
  depth: number
  pathFromRoot: Group[]
}

export type TopLevelGroupItem = {
  root: Group
  descendants: GroupMenuDescendant[]
}

export type ActiveGroupChip = {
  rootId: string
  activeGroup: Group
  trail: Group[]
  label: string
}

/**
 * Organizes groups into top-level chips with each root's nested descendants flattened in
 * depth-first tree order (with orphans and cycles safely lifted to top level by `groupTreeOrder`).
 */
export const buildTopLevelGroupItems = (groups: readonly Group[]): TopLevelGroupItem[] => {
  const ordered = groupTreeOrder(groups)
  const items: TopLevelGroupItem[] = []
  let current: TopLevelGroupItem | undefined
  const pathStack: Group[] = []

  for (const node of ordered) {
    if (node.depth === 0 || !current) {
      current = { root: node.group, descendants: [] }
      items.push(current)
      pathStack.length = 0
      continue
    }
    pathStack.length = Math.max(0, node.depth - 1)
    pathStack.push(node.group)
    current.descendants.push({
      group: node.group,
      depth: node.depth,
      pathFromRoot: [...pathStack],
    })
  }

  return items
}

/**
 * Resolves the active group selection onto its top-level bar chip and `Parent › Child` display label.
 */
export const resolveActiveGroupChip = (
  groups: readonly Group[],
  groupId: string | undefined,
): ActiveGroupChip | undefined => {
  if (!groupId) return undefined

  for (const item of buildTopLevelGroupItems(groups)) {
    if (item.root.id === groupId) {
      return {
        rootId: item.root.id,
        activeGroup: item.root,
        trail: [],
        label: item.root.name,
      }
    }

    const descendant = item.descendants.find((entry) => entry.group.id === groupId)
    if (descendant) {
      return {
        rootId: item.root.id,
        activeGroup: descendant.group,
        trail: descendant.pathFromRoot,
        label: [item.root, ...descendant.pathFromRoot].map((entry) => entry.name).join(' › '),
      }
    }
  }

  return undefined
}

/**
 * Computes the minimal horizontal `scrollLeft` needed to keep a chip visible inside a horizontal
 * scroller while clearing left and right overflow arrows.
 */
export const computeHorizontalScrollTarget = ({
  scrollLeft,
  clientWidth,
  scrollWidth,
  itemLeft,
  itemWidth,
  edgeClearance = 36,
}: {
  scrollLeft: number
  clientWidth: number
  scrollWidth: number
  itemLeft: number
  itemWidth: number
  edgeClearance?: number
}): number => {
  const maxScroll = Math.max(0, scrollWidth - clientWidth)
  if (!(clientWidth > 0) || maxScroll <= 0) return 0

  const safeClearance = Math.max(0, Math.min(edgeClearance, Math.floor((clientWidth - itemWidth) / 2)))
  const clamp = (value: number) => Math.round(Math.max(0, Math.min(maxScroll, value)))

  if (itemWidth + safeClearance * 2 >= clientWidth) {
    return clamp(itemLeft - Math.max(0, Math.floor((clientWidth - itemWidth) / 2)))
  }

  const visibleStart = scrollLeft + safeClearance
  const visibleEnd = scrollLeft + clientWidth - safeClearance
  const itemRight = itemLeft + itemWidth

  if (itemLeft < visibleStart) return clamp(itemLeft - safeClearance)
  if (itemRight > visibleEnd) return clamp(itemRight + safeClearance - clientWidth)
  return clamp(scrollLeft)
}
