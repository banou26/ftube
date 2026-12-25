import { describe, expect, it } from 'vite-plus/test'

import { partyPath } from '../../../src/party/path'
import { embedCode, pageOfLink, pathOfLink, pathOfShare, playerHref, watchIn, watchLink, watchRedirectHref, youtubeShortsLink, youtubeWatchLink } from '../../../src/player/links'

const ORIGIN = 'https://youtube.fkn.app'

describe("the player menu's copied links", () => {
  it("take youtube.com's video link and its playlist to this app's /watch page", () => {
    expect(watchLink(ORIGIN, 'jNQXAC9IVRw')).toBe(`${ORIGIN}/watch?v=jNQXAC9IVRw`)
    expect(watchLink(ORIGIN, 'dQw4w9WgXcQ', { list: 'PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI' }))
      .toBe(`${ORIGIN}/watch?v=dQw4w9WgXcQ&list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI`)
  })

  it('floor the current time to whole seconds, and leave it out under one second as youtube.com does', () => {
    expect(watchLink(ORIGIN, 'jNQXAC9IVRw', { t: 7.6 })).toBe(`${ORIGIN}/watch?v=jNQXAC9IVRw&t=7`)
    expect(watchLink(ORIGIN, 'dQw4w9WgXcQ', { list: 'PL1', t: 14.2 })).toBe(`${ORIGIN}/watch?v=dQw4w9WgXcQ&list=PL1&t=14`)
    // nobody else has a playlist of FTube's own
    expect(watchLink(ORIGIN, 'dQw4w9WgXcQ', { list: 'ftube-1', t: 14.2 })).toBe(`${ORIGIN}/watch?v=dQw4w9WgXcQ&t=14`)
    expect(embedCode({ videoId: 'dQw4w9WgXcQ', width: 560, height: 315, list: 'ftube-1' })).not.toContain('ftube-1')
    expect(watchLink(ORIGIN, 'dQw4w9WgXcQ', { t: 0.4 })).toBe(`${ORIGIN}/watch?v=dQw4w9WgXcQ`)
  })

  it('writes validated start and end params when sharing a clip link, keeping start=0', () => {
    expect(watchLink(ORIGIN, 'dQw4w9WgXcQ', { clip: { start: 0, end: 12 }, t: 40 }))
      .toBe(`${ORIGIN}/watch?v=dQw4w9WgXcQ&start=0&end=12`)
    expect(watchLink(ORIGIN, 'dQw4w9WgXcQ', { list: 'PL1', clip: { start: 4.5, end: 18 } }))
      .toBe(`${ORIGIN}/watch?v=dQw4w9WgXcQ&list=PL1&start=4.5&end=18`)
    expect(watchLink(ORIGIN, 'dQw4w9WgXcQ', { clip: { start: 20, end: 10 }, t: 5 }))
      .toBe(`${ORIGIN}/watch?v=dQw4w9WgXcQ&t=5`)
  })
})

describe("the player menu's embed code", () => {
  it("builds an FTube embed iframe URL at the player's size, with the title escaped for its attribute", () => {
    expect(embedCode({ origin: ORIGIN, videoId: 't0Q2otsqC4I', title: 'Tom & Jerry in "Full" Screen', width: 829.6, height: 466.6 })).toBe(
      `<iframe width="830" height="467" src="${ORIGIN}/embed/t0Q2otsqC4I" title="Tom &amp; Jerry in &quot;Full&quot; Screen"`
      + ' frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"'
      + ' referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>',
    )
  })

  it('supports chromeless ui=0 and extra embed options, and leaves the title out while not known', () => {
    const chromeless = embedCode({
      origin: 'https://0xdead.sdbx.app',
      videoId: 'jNQXAC9IVRw',
      width: 880,
      height: 495,
      chromeless: true,
      autoplay: true,
      mute: true,
      loop: true,
      enableJsApi: true,
      fit: 'cover',
    })
    expect(chromeless).not.toContain('title=')
    expect(chromeless).toContain('src="https://ftube.fkn.app/embed/jNQXAC9IVRw?ui=0&amp;autoplay=1&amp;mute=1&amp;loop=1&amp;enablejsapi=1&amp;fit=cover"')
  })
})

describe('playerHref', () => {
  it.each<[Partial<Parameters<typeof playerHref>[0]>, string]>([
    [{}, '/watch?v=dQw4w9WgXcQ'],
    [{ list: 'PL1' }, '/watch?v=dQw4w9WgXcQ&list=PL1'],
    // counted from 1 in an address
    [{ list: 'PL1', index: 0 }, '/watch?v=dQw4w9WgXcQ&list=PL1&index=1'],
    [{ list: 'PL1', index: 2, clip: { start: 10, end: 20.5 } }, '/watch?v=dQw4w9WgXcQ&list=PL1&index=3&start=10&end=20.5'],
    [{ kind: 'short' }, '/shorts/dQw4w9WgXcQ'],
  ])('names the page of what plays, %j', (session, page) => {
    expect(playerHref({ videoId: 'dQw4w9WgXcQ', kind: 'video', ...session })).toBe(page)
    // a party writes it the same way, or the others would go to the page that they are on when the host leaves it
    expect(partyPath(page)).toBe(page)
    // and its friends take the same video out of it
    expect(watchIn(page.split('?')[1] ?? '')).toEqual(session.kind === 'short' ? undefined : { videoId: 'dQw4w9WgXcQ', ...session })
  })

  it('names none while nothing plays', () => {
    expect(playerHref({ kind: 'video' })).toBeUndefined()
  })
})

describe('watchRedirectHref', () => {
  it('preserves list, positive 1-based index, and start time for embed, watch, and live redirects', () => {
    expect(
      watchRedirectHref('hMbNlxJhR7k', '?list=PL2aBZuCeDwlQvNtHhNJtarm9OewQwVntv&index=5&start=30'),
    ).toBe('/watch?v=hMbNlxJhR7k&list=PL2aBZuCeDwlQvNtHhNJtarm9OewQwVntv&index=5&t=30')

    expect(
      watchRedirectHref('hMbNlxJhR7k', '?list=PL2aBZuCeDwlQvNtHhNJtarm9OewQwVntv&index=5&t=30&si=shared'),
    ).toBe('/watch?v=hMbNlxJhR7k&list=PL2aBZuCeDwlQvNtHhNJtarm9OewQwVntv&index=5&t=30')

    expect(
      watchRedirectHref('rFZHOHl-L8A', '?si=shared&list=PL123&index=2&t=45'),
    ).toBe('/watch?v=rFZHOHl-L8A&list=PL123&index=2&t=45')
  })

  it('prefers explicit t over start and maps videoseries embeds to /playlist', () => {
    expect(watchRedirectHref('dQw4w9WgXcQ', '?t=12&start=30')).toBe('/watch?v=dQw4w9WgXcQ&t=12')
    expect(watchRedirectHref('videoseries', '?list=PLBsP89CPrMeNIuvr9j3_EQaMwaNJ6rhuQ&index=3&start=10'))
      .toBe('/playlist?list=PLBsP89CPrMeNIuvr9j3_EQaMwaNJ6rhuQ')
  })

  it('drops index without list or when not a positive integer, and decodes video ids safely', () => {
    expect(watchRedirectHref('dQw4w9WgXcQ', '?index=5&t=30')).toBe('/watch?v=dQw4w9WgXcQ&t=30')
    for (const bad of ['0', '-1', 'abc', '2.5', '']) {
      expect(watchRedirectHref('dQw4w9WgXcQ', `?list=PL1&index=${encodeURIComponent(bad)}`))
        .toBe('/watch?v=dQw4w9WgXcQ&list=PL1')
    }
    expect(watchRedirectHref('dQw4w9WgXcQ', '?list=PL1&index=03')).toBe('/watch?v=dQw4w9WgXcQ&list=PL1&index=3')
    expect(watchRedirectHref('a%25b', '?list=PL1&index=1')).toBe('/watch?v=a%25b&list=PL1&index=1')
  })

  it('preserves valid clip start and end parameters on redirects without collapsing them to t', () => {
    expect(watchRedirectHref('hMbNlxJhR7k', '?list=PL1&index=2&start=10&end=25'))
      .toBe('/watch?v=hMbNlxJhR7k&list=PL1&index=2&start=10&end=25')
    expect(watchRedirectHref('dQw4w9WgXcQ', '?start=15&end=10&t=5'))
      .toBe('/watch?v=dQw4w9WgXcQ&t=5')
  })

  it('preserves linked comment lc parameters on redirects alongside list, index, and timestamp', () => {
    expect(watchRedirectHref('dQw4w9WgXcQ', '?list=PL1&index=2&t=90&lc=UgzComment123'))
      .toBe('/watch?v=dQw4w9WgXcQ&list=PL1&index=2&t=90&lc=UgzComment123')
  })
})

describe('youtubeWatchLink & youtubeShortsLink (APP-1055)', () => {
  it('builds canonical youtube.com watch and shorts URLs with optional list and timestamp', () => {
    expect(youtubeWatchLink('dQw4w9WgXcQ')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(youtubeWatchLink('dQw4w9WgXcQ', { list: 'PL1', t: 42.9 }))
      .toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1&t=42')
    expect(youtubeShortsLink('y2Vqj-59Hqc')).toBe('https://www.youtube.com/shorts/y2Vqj-59Hqc')
  })
})

describe('pathOfLink', () => {
  const VIDEO = 'dQw4w9WgXcQ'

  it('takes any link to a video to its page, at its time and in its playlist, without what tracks who shared it', () => {
    for (const link of [`https://youtu.be/${VIDEO}?si=who`, `https://www.youtube.com/watch?v=${VIDEO}&pp=who`, `http://m.youtube.com/watch?v=${VIDEO}`,
      `https://music.youtube.com/watch?v=${VIDEO}&feature=share`, `youtube.com/watch?v=${VIDEO}`, `  youtu.be/${VIDEO}\n`, `https://www.youtube.com/live/${VIDEO}`,
      `https://www.youtube-nocookie.com/embed/${VIDEO}`, `https://youtube.fkn.app/watch?v=${VIDEO}`, `https://ftube.fkn.app/embed/${VIDEO}`]) {
      expect(pathOfLink(link), link).toBe(`/watch?v=${VIDEO}`)
    }
    expect(pathOfLink(`https://youtu.be/${VIDEO}?si=who&t=42`)).toBe(`/watch?v=${VIDEO}&t=42`)
    expect(pathOfLink(`https://www.youtube.com/watch?v=${VIDEO}&list=PL1&index=3&t=1m5s`)).toBe(`/watch?v=${VIDEO}&list=PL1&index=3&t=1m5s`)
  })

  it('takes every other link to the page of the same address', () => {
    for (const path of [`/shorts/${VIDEO}`, '/playlist?list=PL1', '/@veritasium', '/@veritasium/videos', '/channel/UCHnyfMqiRRG1u-2MsSQLbXA', '/c/veritasium',
      '/results?search_query=cats', '/post/Ugkx1', '/hashtag/cats']) {
      expect(pathOfLink(`https://www.youtube.com${path}`), path).toBe(path)
    }
    expect(pathOfLink(`https://youtube.com/shorts/${VIDEO}?si=who`)).toBe(`/shorts/${VIDEO}`)
    expect(pathOfLink('https://youtube.com/playlist?list=PL1&si=who')).toBe('/playlist?list=PL1')
    // the invite to a party stands behind the #
    expect(pathOfLink('https://ftube.fkn.app/party#v1.abc')).toBe('/party#v1.abc')
    expect(pathOfLink(`https://ftube.fkn.app/party?v=${VIDEO}#v1.abc`)).toBe(`/party?v=${VIDEO}#v1.abc`)
  })

  it('opens a mix with the video it is named after, and any other list on its page', () => {
    for (const list of [`RD${VIDEO}`, `RDMM${VIDEO}`, `RDAMVM${VIDEO}`]) {
      expect(pathOfLink(`https://youtube.com/playlist?list=${list}&playnext=1&si=who`), list).toBe(`/watch?v=${VIDEO}&list=${list}`)
    }
    for (const list of ['PLkahZjV5wKe_Yh-7VFrP1bxJOtkVzdqeB', 'RDCLAK5uy_kmPRjHDECIcuVwnKsx2Ng7fyNgFKWNJFs', 'WL']) {
      expect(pathOfLink(`https://youtube.com/playlist?list=${list}`), list).toBe(`/playlist?list=${list}`)
    }
  })

  it('never leaves this app over a doubled slash', () => {
    expect(pathOfLink(`https://www.youtube.com//watch?v=${VIDEO}`)).toBe(`/watch?v=${VIDEO}`)
    expect(pathOfLink('https://www.youtube.com//example.com/page')).toBe('/example.com/page')
  })

  it('leaves words, other sites and the bare site to the search', () => {
    for (const text of ['', 'cats', 'cats and dogs', 'youtube', 'youtube.com', 'https://www.youtube.com/', 'https://youtu.be/', 'https://youtu.be/a/b', VIDEO,
      `look ${VIDEO} https://youtu.be/${VIDEO}`, `https://youtube.com.example/watch?v=${VIDEO}`, `https://name@youtube.com/watch?v=${VIDEO}`,
      `https://example.com/watch?v=${VIDEO}`, `javascript:${VIDEO}`]) {
      expect(pathOfLink(text), text).toBeUndefined()
    }
  })
})

describe('pageOfLink', () => {
  const VIDEO = 'dQw4w9WgXcQ'

  it('names the page of this app for a link that a creator wrote (APP-2303)', () => {
    for (const path of ['/playlist?list=PL1', '/@veritasium', '/@veritasium?sub_confirmation=1', '/@veritasium/videos', '/@veritasium/live', '/@veritasium/Community',
      '/channel/UCHnyfMqiRRG1u-2MsSQLbXA', '/c/veritasium/playlists', '/user/1veritasium', '/results?search_query=cats', '/hashtag/cats', '/post/Ugkx1', '/clip/Ugkx1',
      `/shorts/${VIDEO}`]) {
      expect(pageOfLink(`https://www.youtube.com${path}`), path).toBe(path)
    }
    expect(pageOfLink(`https://youtu.be/${VIDEO}?t=42`)).toBe(`/watch?v=${VIDEO}&t=42`)
    expect(pageOfLink(`https://www.youtube.com/live/${VIDEO}`)).toBe(`/watch?v=${VIDEO}`)
    expect(pageOfLink('https://ftube.fkn.app/@veritasium')).toBe('/@veritasium')
  })

  it('names none for what only the website has, and for this app\'s own pages about the person', () => {
    for (const link of ['https://www.youtube.com/', 'https://www.youtube.com/@veritasium/join', 'https://www.youtube.com/channel/UC1/membership',
      'https://www.youtube.com/veritasium', 'https://www.youtube.com/t/terms', 'https://www.youtube.com/premium', 'https://www.youtube.com/feed/history',
      'https://music.youtube.com/browse/MPREb_1', 'https://studio.youtube.com/channel/UC1', 'https://ftube.fkn.app/settings', 'https://ftube.fkn.app/party#v1.abc',
      `https://example.com/watch?v=${VIDEO}`, 'mailto:who@example.com', 'https://']) {
      expect(pageOfLink(link), link).toBeUndefined()
    }
  })
})

describe('pathOfShare', () => {
  const VIDEO = 'dQw4w9WgXcQ'
  const shared = (params: Record<string, string>) => pathOfShare(`?${new URLSearchParams(params)}`)

  it('finds the link in what a phone puts around it (APP-2280)', () => {
    for (const text of [`https://youtu.be/${VIDEO}?si=who`, `Watch "Never" on YouTube https://youtu.be/${VIDEO}?si=who`, `(https://youtu.be/${VIDEO}).`,
      `見て「https://youtu.be/${VIDEO}」LOL`, `one\nhttps://www.youtube.com/watch?v=${VIDEO}&feature=share\ntwo`,
      `https://open.spotify.com/track/1 or https://youtu.be/${VIDEO}, whichever`]) {
      expect(shared({ text }), text).toBe(`/watch?v=${VIDEO}`)
    }
    expect(shared({ text: `look https://youtu.be/${VIDEO}?t=42!` })).toBe(`/watch?v=${VIDEO}&t=42`)
    expect(shared({ text: 'https://youtube.com/@veritasium?si=who' })).toBe('/@veritasium')
  })

  it('takes the address before the text, whatever stands behind it', () => {
    expect(shared({ url: `https://youtu.be/${VIDEO}`, text: 'https://youtu.be/aaaaaaaaaaa' })).toBe(`/watch?v=${VIDEO}`)
    expect(shared({ url: `https://www.youtube.com/watch?v=${VIDEO}」です` })).toBe(`/watch?v=${VIDEO}`)
    expect(shared({ url: `https://youtu.be/${VIDEO})` })).toBe(`/watch?v=${VIDEO}`)
    expect(shared({ url: 'https://example.com/', text: `https://youtu.be/${VIDEO}` })).toBe(`/watch?v=${VIDEO}`)
  })

  it('finds nothing in words, in a link to another site, or in nothing', () => {
    for (const params of [{}, { text: '' }, { text: 'cats and dogs' }, { text: 'https://example.com/watch?v=1' }, { url: 'https://www.youtube.com/' }]) {
      expect(shared(params as Record<string, string>)).toBeUndefined()
    }
  })
})
