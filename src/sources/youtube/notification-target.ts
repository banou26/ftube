import type { SourceNotification, SourceVideoPage } from '../types'

import { isChannelId } from './channel-feed'
import { base64Bytes, protoField } from './protobuf'

type Endpoint = {
  name?: string
  payload?: {
    browseId?: string
    channelId?: string
    videoId?: string
    postId?: string
    commentId?: string
    isLive?: boolean
    params?: string
  }
  metadata?: { url?: string }
}

type Notice = {
  endpoint?: Endpoint
  short_message?: { runs?: { endpoint?: Endpoint }[] }
  menu?: { items?: { endpoint?: Endpoint }[] }
}

export type NotificationIdentity = Pick<SourceNotification, 'channelId' | 'contentType'>

const channelFromPreference = (endpoint?: Endpoint) => {
  if (endpoint?.name !== 'modifyChannelNotificationPreferenceEndpoint' || !endpoint.payload?.params) return
  try {
    // NotificationPreferences.channelId is field 1. Other notification commands use different messages.
    const field = protoField(base64Bytes(endpoint.payload.params), [1])
    return field instanceof Uint8Array ? new TextDecoder().decode(field) : undefined
  } catch {
    return
  }
}

const destination = (path?: string) => {
  if (!path) return
  try {
    const url = new URL(path, 'https://www.youtube.com')
    if (url.protocol === 'https:' && ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname)) return url
  } catch {
    return
  }
}

/** Match only structured destinations and known subscription items. Localized notification copy carries no IDs. */
export const notificationTarget = (input: unknown, known?: ReadonlyMap<string, NotificationIdentity>) => {
  const { endpoint, short_message, menu } = input as Notice
  const payload = endpoint?.payload
  const url = destination(endpoint?.metadata?.url)
  const path = url?.pathname
  const videoId = payload?.videoId || path?.match(/^\/(?:live|shorts)\/([\w-]{11})\/?$/)?.[1]
    || (path === '/watch' ? url?.searchParams.get('v') ?? undefined : undefined)
  if (payload?.commentId || url?.searchParams.has('lc')) return { videoId, contentType: 'OTHER' as const }
  const postId = payload?.postId || path?.match(/^\/post\/([\w-]+)\/?$/)?.[1] || url?.searchParams.get('lb')
  const match = postId ? known?.get(`post:${postId}`) : videoId ? known?.get(`video:${videoId}`) : undefined
  const ids = new Set([
    payload?.channelId, payload?.browseId, match?.channelId,
    path?.match(/^\/channel\/([\w-]+)/)?.[1],
    ...(short_message?.runs ?? []).map(run => run.endpoint?.payload?.browseId),
    ...(menu?.items ?? []).map(item => channelFromPreference(item.endpoint)),
  ].filter((id): id is string => Boolean(id && isChannelId(id))))
  const channelId = ids.size === 1 ? [...ids][0] : undefined
  let contentType: SourceNotification['contentType']
  if (postId) contentType = 'POST'
  else if (videoId) {
    if (payload?.isLive === true || path?.startsWith('/live/')) contentType = 'LIVESTREAM'
    else if (payload?.isLive === false || path?.startsWith('/shorts/') || endpoint?.name === 'reelWatchEndpoint') contentType = 'VIDEO'
    else contentType = match?.contentType
  }
  return { videoId, channelId, contentType }
}

/** Supplement sparse bell destinations with a bounded index of already fetched subscriptions. */
export const rememberNotificationTargets = (known: Map<string, NotificationIdentity>, page: SourceVideoPage) => {
  for (const video of page.items) {
    if (!video.channel?.id || (video.isUpcoming && !video.isLive)) continue
    const contentType = video.isLive ? 'LIVESTREAM' : video.isShort || video.durationSeconds ? 'VIDEO' : undefined
    known.set(`video:${video.id}`, { channelId: video.channel.id, contentType })
  }
  for (const post of page.posts ?? []) {
    if (post.author?.id) known.set(`post:${post.id}`, { channelId: post.author.id, contentType: 'POST' })
  }
  while (known.size > 500) known.delete(known.keys().next().value!)
}
