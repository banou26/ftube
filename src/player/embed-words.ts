import { INTERFACE_LANGUAGE } from '../engine/accept-language'
import { askThroughFrame } from '../frame/ask-frame'
import { simpleRequest } from '../frame/lanes'
import { isComing } from '../frame/protocol'
import { readRefusal } from '../frame/refusal'
import { WEB_CLIENT_VERSION } from '../sources/youtube/client-version'

/** What an embed says of its video. */
export type EmbedWords = {
  id: string
  title?: string | null
  unavailableText?: string | null
  offerText?: string | null
  channel?: { id: string, name: string } | null
}

type Text = { runs?: { text: string }[] }

type NextAnswer = {
  contents?: {
    twoColumnWatchNextResults?: {
      results?: {
        results?: {
          contents?: {
            videoPrimaryInfoRenderer?: { title?: Text, badges?: { metadataBadgeRenderer?: { style?: string, label?: string } }[] }
            videoSecondaryInfoRenderer?: { owner?: { videoOwnerRenderer?: { title?: Text, navigationEndpoint?: { browseEndpoint?: { browseId?: string } } } } }
          }[]
        }
      }
      playlist?: { playlist?: { contents?: { playlistPanelVideoRenderer?: { videoId?: string } }[] } }
    }
  }
  currentVideoEndpoint?: { watchEndpoint?: { videoId?: string } }
}

const NEXT_FIELDS = 'contents/twoColumnWatchNextResults(results/results/contents(videoPrimaryInfoRenderer(title/runs/text,badges/metadataBadgeRenderer(style,label)),videoSecondaryInfoRenderer/owner/videoOwnerRenderer(title/runs/text,navigationEndpoint/browseEndpoint/browseId)),playlist/playlist/contents/playlistPanelVideoRenderer/videoId),currentVideoEndpoint/watchEndpoint/videoId'

const textOf = (text: Text | undefined) => text?.runs?.map(run => run.text).join('')

type PlayerAnswer = { videoDetails?: { author?: string, channelId?: string } }

const PATIENCE_MS = 4_000

const ask = async <Answer>(endpoint: 'next' | 'player', fields: string, client: object, request: object) => {
  const body = {
    context: { client: { clientName: 'WEB', clientVersion: WEB_CLIENT_VERSION, ...client } },
    racyCheckOk: true,
    contentCheckOk: true,
    ...request,
  }
  const response = await askThroughFrame(
    `https://www.youtube.com/youtubei/v1/${endpoint}?prettyPrint=false&$fields=${fields}`,
    simpleRequest('POST', JSON.stringify(body), AbortSignal.timeout(PATIENCE_MS)),
  )
  if (!response.ok) throw new Error(`youtube: HTTP ${response.status} from /${endpoint}`)
  return await response.json() as Answer
}

const askPlayer = (videoId: string) =>
  ask<PlayerAnswer>('player', 'playabilityStatus,videoDetails(author,channelId)', { hl: INTERFACE_LANGUAGE }, { videoId })

/*
 * Asked without the number of a player, YouTube says of each video that plays that "The page needs to be reloaded.", which
 * is not final. Its word on the country is no use: the video itself comes through FKN, from another one (2026-12-26).
 */
const refusalIn = (answer: PlayerAnswer) => {
  const refusal = readRefusal(answer)
  const holds = refusal.final ? !/in your country/.test(refusal.description ?? '') : isComing(refusal)
  return holds ? refusal : undefined
}

/** Why YouTube does not play a video, as far as the browser itself can ask, or undefined when it seems to. */
export const askEmbedRefusal = async (videoId: string) => refusalIn(await askPlayer(videoId))

/**
 * What an embed shows until somebody wants its video, asked by the browser itself in two answers of under 1 KB, where the
 * engine would bring 6 MB for them. The title is in the browser's language, as on YouTube's own embed. Without a `videoId`
 * it is the video at `index` of the list, whose videos are the `videoIds`.
 */
export const askEmbedWords = async ({ videoId, listId, index }: { videoId?: string, listId?: string, index?: number }) => {
  const next = ask<NextAnswer>('next', NEXT_FIELDS, { acceptLanguage: navigator.language }, { videoId, playlistId: listId, playlistIndex: index })
  const id = videoId ?? (await next).currentVideoEndpoint?.watchEndpoint?.videoId
  if (!id) throw new Error('youtube: a list without a video')
  const [{ contents }, player] = await Promise.all([next, askPlayer(id)])
  const page = contents?.twoColumnWatchNextResults
  const parts = page?.results?.results?.contents ?? []
  const primary = parts.find(part => part.videoPrimaryInfoRenderer)?.videoPrimaryInfoRenderer
  const title = textOf(primary?.title)
  const refusal = refusalIn(player)
  if (!title && !refusal) throw new Error('youtube: a video without a title')
  // of a video by several channels only the player's answer names one, and that says nothing to a browser it takes for a robot
  const owner = parts.find(part => part.videoSecondaryInfoRenderer)?.videoSecondaryInfoRenderer?.owner?.videoOwnerRenderer
  const channelId = owner?.navigationEndpoint?.browseEndpoint?.browseId ?? player.videoDetails?.channelId
  const channelName = textOf(owner?.title) ?? player.videoDetails?.author
  const words: EmbedWords = {
    id,
    title,
    offerText: primary?.badges?.find(badge => badge.metadataBadgeRenderer?.style === 'BADGE_STYLE_TYPE_YPC')?.metadataBadgeRenderer?.label,
    channel: channelId && channelName ? { id: channelId, name: channelName } : undefined,
  }
  const videoIds = page?.playlist?.playlist?.contents?.flatMap(entry => entry.playlistPanelVideoRenderer?.videoId ?? []) ?? []
  return { words, refusal, videoIds }
}
