import type { SourceWatchMeta } from '../types'

import { Parser } from 'youtubei.js/web'

import { ownLanguage } from '../../engine/accept-language'
import { WEB_CLIENT_VERSION } from './client-version'
import { normalizeWatchMeta } from './normalize'
import { encodeVideoListParams } from './protobuf'

type Fetch = typeof globalThis.fetch

const RESULTS = 'contents/twoColumnWatchNextResults'

/**
 * Those `fields` of a /next answer, in the browser's language. `acceptLanguage` takes every code that a browser has, while
 * `hl` answers one that YouTube has no page for, such as de-AT or fr-CH, with HTTP 400 (measured 2026-12-26).
 */
const next = async (fetch: Fetch, request: object, fields: string) => {
  const client = { clientName: 'WEB', clientVersion: WEB_CLIENT_VERSION, acceptLanguage: ownLanguage() }
  const response = await fetch(`https://www.youtube.com/youtubei/v1/next?prettyPrint=false&$fields=${fields}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ context: { client }, ...request }),
  })
  if (!response.ok) throw new Error(`youtube: HTTP ${response.status} for texts in ${client.acceptLanguage}`)
  return await response.json() as unknown
}

type PanelAnswer = {
  contents?: {
    twoColumnWatchNextResults?: {
      playlist?: { playlist?: { contents?: { playlistPanelVideoRenderer?: { videoId?: string, title?: { simpleText?: string } } }[] } }
    }
  }
}

/** YouTube answers with no more of a list than this (measured 2026-12-26). */
const MOST_ROWS = 200

/** There is none under this id. For one that there is, YouTube looks for suggestions too and takes three times as long (measured 2026-12-26). */
const NO_VIDEO = 'AAAAAAAAAAA'

const panelTitles = async (fetch: Fetch, ids: readonly string[]) => {
  const rows = 'playlist/playlist/contents/playlistPanelVideoRenderer(videoId,title/simpleText)'
  const { contents } = await next(fetch, { videoId: NO_VIDEO, params: encodeVideoListParams(ids) }, `${RESULTS}/${rows}`) as PanelAnswer
  return (contents?.twoColumnWatchNextResults?.playlist?.playlist?.contents ?? []).flatMap(({ playlistPanelVideoRenderer: row }) =>
    row?.videoId && row.title?.simpleText ? [{ id: row.videoId, title: row.title.simpleText }] : [])
}

/** The titles of `ids` in the browser's language, without those of videos that nobody can watch. */
export const ownTitles = async (fetch: Fetch, ids: readonly string[]) => {
  const steps = Array.from({ length: Math.ceil(ids.length / MOST_ROWS) }, (_, step) => ids.slice(step * MOST_ROWS, (step + 1) * MOST_ROWS))
  return (await Promise.all(steps.map(step => panelTitles(fetch, step)))).flat()
}

const PAGE_FIELDS = [
  `${RESULTS}/results/results/contents(videoPrimaryInfoRenderer/title,videoSecondaryInfoRenderer/attributedDescription)`,
  // the chapters, which are lines of the description
  'playerOverlays/playerOverlayRenderer/decoratedPlayerBarRenderer/decoratedPlayerBarRenderer/playerBar/multiMarkersPlayerBarRenderer/markersMap(key,value/chapters/chapterRenderer(title,timeRangeStartMillis,thumbnail))',
].join()

/** What its creator wrote on a video's page, in the browser's language. */
export const ownPageText = async (fetch: Fetch, id: string): Promise<Partial<SourceWatchMeta> | undefined> => {
  const answer = await next(fetch, { videoId: id, racyCheckOk: true, contentCheckOk: true }, PAGE_FIELDS)
  const page = normalizeWatchMeta(Parser.parseResponse(answer as never), id)
  if (!page?.title) return undefined
  const { title, titleRuns, description, descriptionRuns, chapters } = page
  return {
    title,
    titleRuns,
    ...(description ? { description, descriptionRuns } : {}),
    ...(chapters.length > 0 ? { chapters } : {}),
  }
}
