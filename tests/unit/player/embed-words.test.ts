import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { createYoutubeFetch } from '../../../src/frame/lanes'
import { askEmbedWords } from '../../../src/player/embed-words'

const askThroughFrame = vi.hoisted(() => vi.fn<(url: string, init: RequestInit) => Promise<Response>>())

vi.mock('../../../src/frame/ask-frame', () => ({ askThroughFrame }))

const notice = (title: string, description: string) =>
  ({ playerInterstitialRenderer: { content: { interstitialViewModel: { title: { content: title }, description: { content: description } } } } })

// what YouTube says to a question without the number of a player, cut down (2026-12-26)
const PLAYS = {
  status: 'UNPLAYABLE',
  reason: 'The page needs to be reloaded.',
  errorScreen: { playerErrorMessageRenderer: { reason: { runs: [{ text: 'The page needs to be reloaded.' }] } } },
}
const GONE = { status: 'ERROR', reason: 'This video is unavailable', errorScreen: notice('Video unavailable', 'This video is unavailable') }
const NOT_HERE = {
  status: 'UNPLAYABLE',
  reason: 'Video unavailable',
  errorScreen: notice('Video unavailable', 'The uploader has not made this video available in your country'),
}
const NOT_AVAILABLE = { status: 'UNPLAYABLE', reason: 'Video unavailable', errorScreen: notice('Video unavailable', 'This video is not available') }
const NO_RECORDING = { status: 'UNPLAYABLE', reason: 'This live stream recording is not available.' }
const FOR_MEMBERS = {
  status: 'UNPLAYABLE',
  reason: 'Join this channel to get access to members-only content.',
  errorScreen: { playerLegacyDesktopYpcOfferRenderer: { itemTitle: 'Members-only content', itemThumbnail: 'https://yt3.ggpht.com/c', offerDescription: 'Join this channel to get access to members-only content.' } },
}
const AGE = {
  status: 'LOGIN_REQUIRED',
  reason: 'Sign in to confirm your age',
  errorScreen: notice('Sign in to confirm your age', 'This video may be inappropriate for some users.'),
  desktopLegacyAgeGateReason: 1,
}
const ROBOT = { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you’re not a bot' }
const COMING = {
  status: 'LIVE_STREAM_OFFLINE',
  reason: 'This live event will begin in 2 days.',
  liveStreamability: {
    liveStreamabilityRenderer: {
      offlineSlate: { liveStreamOfflineSlateRenderer: { scheduledStartTime: '1798455600', mainText: { runs: [{ text: 'Live in ' }, { text: '2 days' }] } } },
      pollDelayMs: '15000',
    },
  },
}

const BLENDER = { id: 'UCSMOQeBJ2RAnuFungnQOxLg', name: 'Blender' }
const OWNER = { title: { runs: [{ text: BLENDER.name }] }, navigationEndpoint: { browseEndpoint: { browseId: BLENDER.id } } }

const nextOf = (videoId: string | undefined, title?: string, { badges, list, live, owner = OWNER }: { badges?: object[], list?: string[], live?: boolean, owner?: object } = {}) => ({
  contents: {
    twoColumnWatchNextResults: {
      results: {
        results: {
          contents: title
            ? [{ videoPrimaryInfoRenderer: { title: { runs: [{ text: title }] }, badges, viewCount: { videoViewCountRenderer: { isLive: live } } } }, { videoSecondaryInfoRenderer: { owner: { videoOwnerRenderer: owner } } }, {}]
            : [{}],
        },
      },
      ...(list && { playlist: { playlist: { contents: list.map(id => ({ playlistPanelVideoRenderer: { videoId: id } })) } } }),
    },
  },
  ...(videoId && { currentVideoEndpoint: { watchEndpoint: { videoId } } }),
})

const FILM_BADGES = [
  { metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_SIMPLE', label: 'CC' } },
  { metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_YPC', label: 'Free with ads' } },
]
const MEMBERS_BADGES = [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_MEMBERS_ONLY', label: 'Members only' } }]

const answer = (next: object, playabilityStatus: object, videoDetails?: object) => askThroughFrame.mockImplementation(async url =>
  Response.json(url.includes('/v1/next?') ? next : { playabilityStatus, videoDetails }))

const asked = () => askThroughFrame.mock.calls.map(([url, init]) => ({
  endpoint: new URL(url).pathname.replace('/youtubei/v1/', ''),
  ...JSON.parse(init.body as string) as { context: { client: object } } & Record<string, unknown>,
}))

beforeEach(() => {
  askThroughFrame.mockReset()
  vi.stubGlobal('navigator', { language: 'ja' })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('askEmbedWords', () => {
  it('reads what an embed shows out of two small answers, the title in the browser\'s language', async () => {
    answer(nextOf('aqz-KE-bpKQ', 'Big Buck Bunny 60fps 4K'), PLAYS)
    expect(await askEmbedWords({ videoId: 'aqz-KE-bpKQ' })).toEqual({
      words: { id: 'aqz-KE-bpKQ', title: 'Big Buck Bunny 60fps 4K', offerText: undefined, channel: BLENDER, live: undefined },
      refusal: undefined,
      videoIds: [],
    })
    expect(asked()).toMatchObject([
      { endpoint: 'next', videoId: 'aqz-KE-bpKQ', context: { client: { clientName: 'WEB', acceptLanguage: 'ja' } } },
      { endpoint: 'player', videoId: 'aqz-KE-bpKQ', context: { client: { clientName: 'WEB', hl: 'en' } } },
    ])
    // YouTube answers for the language of `hl` where there is one
    expect(asked()[0]!.context.client).not.toHaveProperty('hl')
    for (const [url, { credentials }] of askThroughFrame.mock.calls) {
      expect([new URL(url).searchParams.has('$fields'), credentials]).toEqual([true, 'omit'])
    }
  })

  it('tells a live stream', async () => {
    answer(nextOf('rFZHOHl-L8A', 'News', { live: true }), PLAYS)
    expect(await askEmbedWords({ videoId: 'rFZHOHl-L8A' })).toMatchObject({ words: { title: 'News', live: true } })
    expect(new URL(askThroughFrame.mock.calls[0]![0]).searchParams.get('$fields')).toContain('viewCount/videoViewCountRenderer/isLive')
  })

  it('says why a film does not play and what it takes to watch it', async () => {
    answer(nextOf('YF0lpFHGO-M', 'A film', { badges: FILM_BADGES }), NOT_AVAILABLE)
    expect(await askEmbedWords({ videoId: 'YF0lpFHGO-M' })).toMatchObject({
      words: { title: 'A film', offerText: 'Free with ads' },
      refusal: { status: 'UNPLAYABLE', title: 'Video unavailable', final: true },
    })
  })

  it('names the first channel of a video by two, and goes without where YouTube takes the browser for a robot', async () => {
    const next = nextOf('e3fz3dqhN44', 'Quantum Computers', { owner: {} })
    answer(next, PLAYS, { author: 'Cleo Abram', channelId: 'UC415bOPUcGSamy543abLmRA' })
    expect((await askEmbedWords({ videoId: 'e3fz3dqhN44' })).words.channel).toEqual({ id: 'UC415bOPUcGSamy543abLmRA', name: 'Cleo Abram' })
    answer(next, ROBOT)
    expect(await askEmbedWords({ videoId: 'e3fz3dqhN44' })).toMatchObject({ words: { title: 'Quantum Computers', channel: undefined }, refusal: undefined })
  })

  it('has no title for a video that is gone, and says so', async () => {
    answer(nextOf(undefined), GONE)
    expect(await askEmbedWords({ videoId: 'xxxxxxxxxxx' })).toMatchObject({
      words: { id: 'xxxxxxxxxxx', title: undefined, channel: undefined },
      refusal: { title: 'Video unavailable', description: 'This video is unavailable', final: true },
    })
  })

  it('finds the video of a list, and the others in it', async () => {
    answer(nextOf('pFWvGjPg9Us', 'The fourth', { list: ['_ZUqEla8nko', 'eWpr7qU8hJs', 'hUYP14z7zOQ', 'pFWvGjPg9Us'] }), PLAYS)
    expect(await askEmbedWords({ listId: 'PLTEST1', index: 3 })).toMatchObject({
      words: { id: 'pFWvGjPg9Us', title: 'The fourth' },
      videoIds: ['_ZUqEla8nko', 'eWpr7qU8hJs', 'hUYP14z7zOQ', 'pFWvGjPg9Us'],
    })
    expect(asked()).toMatchObject([{ endpoint: 'next', playlistId: 'PLTEST1', playlistIndex: 3 }, { endpoint: 'player', videoId: 'pFWvGjPg9Us' }])
  })

  it('fails where YouTube does not answer the browser, so that the engine is asked', async () => {
    askThroughFrame.mockImplementation(async () => new Response('', { status: 403 }))
    await expect(askEmbedWords({ videoId: 'aqz-KE-bpKQ' })).rejects.toThrow('HTTP 403')
    askThroughFrame.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(askEmbedWords({ videoId: 'aqz-KE-bpKQ' })).rejects.toThrow('Failed to fetch')
    // a private list, then a video with neither a title nor a reason
    answer(nextOf(undefined), GONE)
    await expect(askEmbedWords({ listId: 'PLPRIVATE' })).rejects.toThrow('without a video')
    answer(nextOf('aqz-KE-bpKQ'), ROBOT)
    await expect(askEmbedWords({ videoId: 'aqz-KE-bpKQ' })).rejects.toThrow('without a title')
  })

  it('asks nothing while the engine leaves YouTube alone, which did not answer this browser', async () => {
    vi.stubGlobal('localStorage', { getItem: () => String(Date.now() + 60_000) })
    answer(nextOf('aqz-KE-bpKQ', 'A title'), PLAYS)
    await expect(askEmbedWords({ videoId: 'aqz-KE-bpKQ' })).rejects.toThrow('does not answer')
    expect(askThroughFrame).not.toHaveBeenCalled()
  })

  it('waits for a silent YouTube in the engine\'s place, which then asks through FKN at once', async () => {
    askThroughFrame.mockRejectedValue(new DOMException('signal timed out', 'TimeoutError'))
    await expect(askEmbedWords({ videoId: 'aqz-KE-bpKQ' })).rejects.toThrow('timed out')
    vi.useFakeTimers()
    const throughFkn = vi.fn(() => new Promise<Response>(() => {}))
    const youtubeFetch = createYoutubeFetch({
      signedIn: false,
      direct: () => new Promise(() => {}),
      catalog: throughFkn,
      session: throughFkn,
      media: throughFkn,
      report: () => {},
    })
    void youtubeFetch('https://www.youtube.com/youtubei/v1/player', { method: 'POST', body: '{}' })
    await vi.advanceTimersByTimeAsync(0)
    expect(throughFkn).toHaveBeenCalledOnce()
  })

  it.each([
    ['plays', PLAYS],
    // each of these can be meant for the one who asks, and the video comes through FKN, from another address
    ['is asked by what looks like a robot', ROBOT],
    ['is not for this country', NOT_HERE],
    ['is not available, without a reason', NOT_AVAILABLE],
    ['is gone, though its page has it', GONE],
  ])('lets a video be pressed that %s', async (_which, status) => {
    answer(nextOf('aqz-KE-bpKQ', 'A title'), status)
    expect(await askEmbedWords({ videoId: 'aqz-KE-bpKQ' })).toMatchObject({ words: { title: 'A title' }, refusal: undefined })
  })

  it.each([
    ['is not for everybody', AGE, undefined, { title: 'Sign in to confirm your age', final: true }],
    ['is for the members of its channel', FOR_MEMBERS, MEMBERS_BADGES, { title: 'Members-only content', final: true }],
    ['is a film of another country', NOT_HERE, FILM_BADGES, { title: 'Video unavailable', final: true }],
    ['is an ended stream without a recording', NO_RECORDING, undefined, { title: 'This live stream recording is not available.', final: true }],
    ['has not begun', COMING, undefined, { title: 'Live in 2 days', startsAt: 1_798_455_600_000, pollMs: 15_000, final: false }],
  ])('says at once of a video that it %s', async (_which, status, badges, refusal) => {
    answer(nextOf('aqz-KE-bpKQ', 'A title', { badges }), status)
    expect((await askEmbedWords({ videoId: 'aqz-KE-bpKQ' })).refusal).toMatchObject(refusal)
  })
})
