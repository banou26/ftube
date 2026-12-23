import { describe, expect, it } from 'vite-plus/test'

import { embedCode, pathOfLink, watchLink, watchRedirectHref, youtubeShortsLink, youtubeWatchLink } from '../../../src/player/links'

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
  })

  it('leaves words, other sites and the bare site to the search', () => {
    for (const text of ['', 'cats', 'cats and dogs', 'youtube', 'youtube.com', 'https://www.youtube.com/', 'https://youtu.be/', 'https://youtu.be/a/b', VIDEO,
      `look ${VIDEO} https://youtu.be/${VIDEO}`, `https://youtube.com.example/watch?v=${VIDEO}`, `https://name@youtube.com/watch?v=${VIDEO}`,
      `https://example.com/watch?v=${VIDEO}`, `javascript:${VIDEO}`]) {
      expect(pathOfLink(text), text).toBeUndefined()
    }
  })
})
