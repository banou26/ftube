export const DEFAULT_SIDEBAR_FIT_COUNT = 8
export const MIN_SIDEBAR_FIT_COUNT = 4
export const COMPACT_CARD_PITCH_PX = 104

export type EndOfCommentsSplitInput = {
  totalRelated: number
  hasMoreRelated: boolean
  commentsEnded: boolean
  oneColumn: boolean
  showingSuggestionsTab: boolean
  sidebarFitCount: number
  frozenSidebarCount?: number
}

export type EndOfCommentsSplit = {
  showEndGrid: boolean
  sidebarCount: number
  gridStartIndex: number
  sidebarInfiniteScroll: boolean
  autoLoadForGrid: boolean
}

/**
 * Decides how related videos split between the narrow desktop sidebar and the full-width
 * grid shown below comments once comments finish loading.
 */
export const computeEndOfCommentsSplit = ({
  totalRelated,
  hasMoreRelated,
  commentsEnded,
  oneColumn,
  showingSuggestionsTab,
  sidebarFitCount,
  frozenSidebarCount,
}: EndOfCommentsSplitInput): EndOfCommentsSplit => {
  if (oneColumn) {
    return {
      showEndGrid: false,
      sidebarCount: totalRelated,
      gridStartIndex: totalRelated,
      sidebarInfiniteScroll: false,
      autoLoadForGrid: false,
    }
  }
  if (!commentsEnded) {
    return {
      showEndGrid: false,
      sidebarCount: totalRelated,
      gridStartIndex: totalRelated,
      sidebarInfiniteScroll: true,
      autoLoadForGrid: false,
    }
  }
  const sidebarCap = frozenSidebarCount ?? Math.min(totalRelated, Math.max(0, sidebarFitCount))
  const sidebarCount = Math.min(totalRelated, sidebarCap)
  if (!showingSuggestionsTab) {
    return {
      showEndGrid: totalRelated > 0 || hasMoreRelated,
      sidebarCount,
      gridStartIndex: 0,
      sidebarInfiniteScroll: false,
      autoLoadForGrid: totalRelated === 0 && hasMoreRelated,
    }
  }
  const hasRemainder = totalRelated > sidebarCount
  const gridStartIndex = hasRemainder || hasMoreRelated ? sidebarCount : 0
  return {
    showEndGrid: totalRelated > 0 || hasMoreRelated,
    sidebarCount,
    gridStartIndex,
    sidebarInfiniteScroll: false,
    autoLoadForGrid: !hasRemainder && hasMoreRelated,
  }
}
