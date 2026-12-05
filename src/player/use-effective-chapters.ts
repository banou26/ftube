import type { TranscriptPanel } from '../generated/graphql'
import type { PlayerChapter } from './chapters'

import { useMemo } from 'preact/hooks'
import { useQuery } from 'urql'

import { useSetting } from '../settings'
import { segmentTranscriptToChapters } from './auto-chapters'
import { TRANSCRIPT_QUERY } from './transcript-query'

const EMPTY_CHAPTERS: readonly PlayerChapter[] = []

/**
 * Resolves effective chapters for a video: returns channel-set chapters verbatim whenever present,
 * and otherwise derives automatic chapters from the video's transcript when `autoChapters` is enabled.
 */
export const useEffectiveChapters = ({
  channelChapters,
  transcriptPanel,
  disabled = false,
  requestPolicy = 'cache-first',
}: {
  channelChapters?: readonly PlayerChapter[]
  transcriptPanel?: TranscriptPanel | null
  disabled?: boolean
  requestPolicy?: 'cache-first' | 'cache-only'
}): readonly PlayerChapter[] => {
  const autoChapters = useSetting('autoChapters')
  const hasChannelChapters = (channelChapters?.length ?? 0) > 0
  const shouldFetch = autoChapters && !disabled && !hasChannelChapters && Boolean(transcriptPanel)

  const [result] = useQuery({
    query: TRANSCRIPT_QUERY,
    variables: {
      panelId: transcriptPanel?.panelId ?? '',
      params: transcriptPanel?.params ?? '',
    },
    requestPolicy,
    pause: !shouldFetch,
  })

  // Guard against urql returning the previous video's cached transcript during rapid navigation.
  const matchesPanel = Boolean(
    shouldFetch
    && transcriptPanel
    && result.operation?.variables.panelId === transcriptPanel.panelId
    && result.operation?.variables.params === transcriptPanel.params,
  )
  const sections = matchesPanel ? result.data?.transcript?.sections : undefined

  const generated = useMemo(
    () => (sections ? segmentTranscriptToChapters(sections) : EMPTY_CHAPTERS),
    [sections],
  )

  if (hasChannelChapters) return channelChapters!
  if (!shouldFetch) return EMPTY_CHAPTERS
  return generated
}
