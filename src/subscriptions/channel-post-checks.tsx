import type { DismissedState } from '../components/dismissed-videos'
import type { PostCardData } from '../components/post-card'
import type { VideoCardData } from '../components/video-card'

import { css } from '@emotion/react'
import { useState } from 'preact/hooks'
import { useClient } from 'urql'

import { chipStyle } from '../components/ui/choice-styles'
import { matchesBlockedChannels } from '../feeds/filter'
import { CommunityPostsDocument } from '../generated/graphql'

const BATCH_SIZE = 3
type Channel = NonNullable<VideoCardData['channel']>
type Result = 'loading' | 'failed' | PostCardData[]

/** Check the first Posts page of at most three visible creators per explicit request. */
export const useChannelPostChecks = (
  videos: readonly VideoCardData[],
  channelIds: ReadonlySet<string> | undefined,
  blocked: readonly string[],
  dismissed?: DismissedState,
) => {
  const client = useClient()
  const [results, setResults] = useState(new Map<string, Result>())
  const available = new Map<string, Channel>()
  for (const video of videos) {
    const channel = video.channel
    if (!channel || available.has(channel.id) || (channelIds && !channelIds.has(channel.id))) continue
    if (dismissed?.channels.has(channel.id) || matchesBlockedChannels({ channel }, blocked)) continue
    available.set(channel.id, channel)
  }
  const channels = [...available.values()]
  const next = channels.filter(channel => !results.has(channel.id)).slice(0, BATCH_SIZE)
  const checked = channels.filter(channel => results.has(channel.id))
  const loading = checked.some(channel => results.get(channel.id) === 'loading')
  const posts = checked.flatMap(({ id }) => {
    const result = results.get(id)
    return Array.isArray(result) ? result : []
  })
  const check = async (channel: Channel) => {
    const channelId = channel.id
    setResults(previous => new Map(previous).set(channelId, 'loading'))
    try {
      const response = await client.query(CommunityPostsDocument, { channelId }, {
        requestPolicy: results.has(channelId) ? 'network-only' : 'cache-first',
      }).toPromise()
      if (!response.error && response.data) {
        const posts = response.data.communityPosts.items.filter(post => post.author?.id === channelId)
        setResults(previous => new Map(previous).set(channelId, posts))
        return
      }
    } catch {
      // Keep the other creators' results and retry this one independently.
    }
    setResults(previous => new Map(previous).set(channelId, 'failed'))
  }
  return { channels, next, checked, results, loading, posts, check }
}

const style = css`
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 0.8rem 1.2rem;
  margin-bottom: 1.6rem;
  color: var(--text-secondary);
  font-size: 1.3rem;
  overflow-wrap: anywhere;

  button { ${chipStyle} }
  summary { cursor: pointer; }
  details { min-width: 0; }
  ul { max-height: 18rem; overflow-y: auto; margin-top: 0.8rem; }
  li { padding: 0.4rem 0; }
`

/** Report the exact subset checked when YouTube only returns videos in the subscription feed. */
export const ChannelPostChecks = ({ checks }: { checks: ReturnType<typeof useChannelPostChecks> }) => {
  const { channels, next, checked, results, check, loading } = checks
  if (!channels.length) return null
  const failures = checked.filter(channel => results.get(channel.id) === 'failed')
  const completed = checked.filter(channel => Array.isArray(results.get(channel.id))).length
  return (
    <div css={style}>
      {(next.length > 0 || loading) && (
        <button type='button' disabled={loading} onClick={() => next.forEach(channel => { void check(channel) })}>
          {loading ? 'Checking posts…' : checked.length ? `Check next ${next.length}` : 'Check channel posts'}
        </button>
      )}
      <details>
        <summary>
          {completed} of {channels.length} channels checked from loaded updates
          {failures.length > 0 ? ` (${failures.length} failed)` : ''}
        </summary>
        <ul>
          {[...checked, ...next].map(channel => {
            const result = results.get(channel.id)
            return (
              <li key={channel.id}>
                {channel.name} · {result === 'failed'
                  ? <button type='button' onClick={() => void check(channel)}>Retry</button>
                  : result === 'loading' ? 'Checking…'
                  : result ? `${result.length} ${result.length === 1 ? 'post' : 'posts'}` : 'Up next'}
              </li>
            )
          })}
        </ul>
      </details>
    </div>
  )
}
