import { describe, expect, it } from 'vite-plus/test'

import { computeEndOfCommentsSplit } from '../../../src/components/watch-end-suggestions'

describe('computeEndOfCommentsSplit', () => {
  it('keeps full related list and infinite scroll in sidebar before comments end', () => {
    expect(computeEndOfCommentsSplit({
      totalRelated: 20,
      hasMoreRelated: true,
      commentsEnded: false,
      oneColumn: false,
      showingSuggestionsTab: true,
      sidebarFitCount: 8,
    })).toEqual({
      showEndGrid: false,
      sidebarCount: 20,
      gridStartIndex: 20,
      sidebarInfiniteScroll: true,
      autoLoadForGrid: false,
    })
  })

  it('never shows the bottom end grid in one-column layout', () => {
    expect(computeEndOfCommentsSplit({
      totalRelated: 20,
      hasMoreRelated: true,
      commentsEnded: true,
      oneColumn: true,
      showingSuggestionsTab: true,
      sidebarFitCount: 8,
    })).toEqual({
      showEndGrid: false,
      sidebarCount: 20,
      gridStartIndex: 20,
      sidebarInfiniteScroll: false,
      autoLoadForGrid: false,
    })
  })

  it('caps sidebar to fitted height and moves remaining videos to bottom grid when comments are short', () => {
    expect(computeEndOfCommentsSplit({
      totalRelated: 20,
      hasMoreRelated: true,
      commentsEnded: true,
      oneColumn: false,
      showingSuggestionsTab: true,
      sidebarFitCount: 8,
    })).toEqual({
      showEndGrid: true,
      sidebarCount: 8,
      gridStartIndex: 8,
      sidebarInfiniteScroll: false,
      autoLoadForGrid: false,
    })
  })

  it('freezes sidebar at loaded count and auto-loads more for the bottom grid when comments are long', () => {
    expect(computeEndOfCommentsSplit({
      totalRelated: 20,
      hasMoreRelated: true,
      commentsEnded: true,
      oneColumn: false,
      showingSuggestionsTab: true,
      sidebarFitCount: 40,
      frozenSidebarCount: 20,
    })).toEqual({
      showEndGrid: true,
      sidebarCount: 20,
      gridStartIndex: 20,
      sidebarInfiniteScroll: false,
      autoLoadForGrid: true,
    })
  })

  it('shows all loaded videos in the bottom grid when related videos are exhausted and sidebar fits them', () => {
    expect(computeEndOfCommentsSplit({
      totalRelated: 6,
      hasMoreRelated: false,
      commentsEnded: true,
      oneColumn: false,
      showingSuggestionsTab: true,
      sidebarFitCount: 20,
    })).toEqual({
      showEndGrid: true,
      sidebarCount: 6,
      gridStartIndex: 0,
      sidebarInfiniteScroll: false,
      autoLoadForGrid: false,
    })
  })

  it('shows all related videos in the bottom grid when the sidebar is on another tab', () => {
    expect(computeEndOfCommentsSplit({
      totalRelated: 12,
      hasMoreRelated: true,
      commentsEnded: true,
      oneColumn: false,
      showingSuggestionsTab: false,
      sidebarFitCount: 6,
    })).toEqual({
      showEndGrid: true,
      sidebarCount: 6,
      gridStartIndex: 0,
      sidebarInfiniteScroll: false,
      autoLoadForGrid: false,
    })
  })
})
