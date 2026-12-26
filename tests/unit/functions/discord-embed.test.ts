/// <reference types="vite/client" />
import { describe, expect, it, vi } from 'vite-plus/test'

import page from '../../../index.html?raw'
import manifest from '../../../public/app.webmanifest?raw'
import routes from '../../../public/_routes.json'
import {
  extractYoutubeMeta,
  handleEmbedRequest,
  handleOembedRequest,
  handleStandardOembedRequest,
  isLinkReader,
  onRequest,
  renderEmbedHtml,
  youtubeEmbedRedirect,
  type EmbedMeta,
} from '../../../functions/_middleware'

const WATCH_HTML = `<!doctype html><html><head>
<title>Rockstar actually thought of this.. - YouTube</title>
<meta name="description" content="Fallback description">
<meta content="YouTube" property="og:site_name">
<meta property="og:url" content="https://www.youtube.com/watch?v=q4zQN5r-TZg">
<meta property="og:title" content="Rockstar actually &amp; truly thought of this &#39;now&#39;..">
<meta property="og:image" content="https://i.ytimg.com/vi/q4zQN5r-TZg/maxresdefault.jpg">
<meta property="og:image:width" content="1280">
<meta property="og:image:height" content="720">
<meta content="This is &quot;GTA 6&quot; Gameplay" property="og:description">
<meta property="og:type" content="video.other">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="https://i.ytimg.com/vi/q4zQN5r-TZg/maxresdefault.jpg">
<span itemprop="author" itemscope itemtype="http://schema.org/Person"><link href="http://www.youtube.com/@muaxh03" itemprop="url"><link itemprop="name" content="Muaxh03 &amp; Friends"></span>
<meta itemprop="datePublished" content="2026-11-18T05:27:54-08:00">
</head><body></body></html>`

const SHORTS_HTML = `<!doctype html><html><head>
<meta property="og:title" content="Refuse To Give Up&#128293;">
<meta property="og:description" content="Short desc">
<meta property="og:image" content="https://i.ytimg.com/vi/y2Vqj-59Hqc/oar2.jpg">
<meta property="og:image:width" content="576">
<meta property="og:image:height" content="720">
<meta property="og:type" content="video.other">
<meta name="twitter:card" content="player">
<span itemprop="author"><link itemprop="url" href="http://www.youtube.com/@ZenMindset-xe"><link itemprop="name" content="Zen Mindset"></span>
<meta itemprop="datePublished" content="2026-10-02T01:29:50-07:00">
</head></html>`

const CHANNEL_HTML = `<!doctype html><html><head>
<meta property="og:title" content="Marques Brownlee">
<meta property="og:description" content="Tech videos">
<meta property="og:image" content="https://yt3.googleusercontent.com/mkbhd.jpg">
<meta property="og:image:width" content="900">
<meta property="og:image:height" content="900">
<meta property="og:type" content="profile">
<meta name="twitter:card" content="summary">
<span itemprop="author"><link itemprop="url" href="https://www.youtube.com/channel/UCBJycsmduvYEL83R_U4JriQ"><link itemprop="name" content="Marques Brownlee"></span>
</head></html>`

/** What the programs that make a card of a link really send, and where that is written. */
const READERS = {
  // https://developers.facebook.com/documentation/business-messaging/whatsapp/link-previews
  'WhatsApp on Android': 'WhatsApp/2.22.20.72 A',
  'WhatsApp on the web': 'WhatsApp/2.2236.3 N',
  // Signal's own code: LinkPreviewRepository.java on Android, linkPreviewFetch.dom.ts on a computer
  Signal: 'WhatsApp/2',
  // https://developers.facebook.com/docs/sharing/webmasters/web-crawlers
  'Facebook, Messenger and Instagram': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
  'the same, in short': 'facebookexternalhit/1.1',
  // https://api.slack.com/robots
  Slack: 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
  // https://github.com/monperrus/crawler-user-agents
  Discord: 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
  Telegram: 'TelegramBot (like TwitterBot)',
  X: 'Twitterbot/1.0',
  LinkedIn: 'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)',
  'Teams and Skype': 'Mozilla/5.0 (Windows NT 6.1; WOW64) SkypeUriPreview Preview/0.5',
  Reddit: 'Mozilla/5.0 (compatible; redditbot/1.0; +http://www.reddit.com/feedback)',
  VK: 'Mozilla/5.0 (compatible; vkShare; +http://vk.com/dev/Share)',
  Notion: 'Notion/1.0 (https://notion.so; team@makenotion.com)',
  Mattermost: 'Mattermost-Bot/1.1',
  Matrix: 'Synapse (bot; +https://github.com/matrix-org/synapse)',
  Applebot: 'Mozilla/5.0 (compatible; Applebot/0.3; +http://www.apple.com/go/applebot)',
  Googlebot: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  'Google Chat': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/56.0.2924.87 Safari/537.36 Google-PageRenderer Google (+https://developers.google.com/+/web/snippet/)',
  // https://developers.google.com/crawling/docs/crawlers-fetchers/google-user-triggered-fetchers
  'Google Messages': 'GoogleMessages',
  // https://github.com/omrilotan/isbot/blob/main/fixtures/browsers.yml
  Viber: 'Viber/12.8.0.1 CFNetwork/1121.2.2 Darwin/19.3.0',
  // https://opengraphplus.com/consumers/apple
  iMessage: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0',
  // https://udger.com/resources/ua-list/bot-detail?bot=line-poker
  LINE: 'facebookexternalhit/1.1;line-poker/1.0',
  // https://devtalk.kakao.com/t/open-graph/145458
  KakaoTalk: 'facebookexternalhit/1.1; kakaotalk-scrap/1.0; +https://devtalk.kakao.com/t/scrap/33984',
  // Mastodon's own code: fetch_link_card_service.rb
  Mastodon: 'Mastodon/4.5.0 (http.rb/5.3.1; +https://mastodon.social/) Bot',
  // https://github.com/bluesky-social/social-app/issues/6538
  Bluesky: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Bluesky Cardyb/1.1; +mailto:support@bsky.app) Chrome/W.X.Y.Z Safari/537.36',
}

/** Browsers of people, most of them inside a chat app, by https://github.com/omrilotan/isbot/blob/main/fixtures/browsers.yml */
const PEOPLE = {
  Chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  'a phone of Cubot': 'Mozilla/5.0 (Linux; Android 6.0; CUBOT MAX) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/72.0.3626.121 Mobile Safari/537.36',
  'Viber on a phone': 'Mozilla/5.0 (Linux; Android 7.1.2; G011A Build/N2G48H; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/66.0.3359.158 Safari/537.36 Viber/11.9.5.8',
  'Viber on a computer': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_4) AppleWebKit/537.36 (KHTML, like Gecko) QtWebEngine/5.6.0 Chrome/45.0.2454.101 Safari/537.36 Viber',
  Discord: 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) discord/0.0.306 Chrome/78.0.3904.130 Electron/7.1.11 Safari/537.36',
  Facebook: 'Mozilla/5.0 (Linux; Android 9; SM-G950U Build/PPR1.180610.011; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/80.0.3987.149 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/263.0.0.46.121;]',
  Instagram: 'Mozilla/5.0 (iPhone; CPU iPhone OS 13_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 123.1.0.26.115 (iPhone11,8; iOS 13_3; en_US; en-US; scale=2.00; 828x1792; 190542906)',
  X: 'Mozilla/5.0 (iPad; CPU OS 10_3_4 like Mac OS X) AppleWebKit/603.1.30 (KHTML, like Gecko) Mobile/14G61 Twitter for iPhone/7.51.5',
}

/** What `path` answers whoever sends `userAgent`, and what it asked YouTube, which answers with `page`. */
const ask = async (path: string, userAgent: string, page = () => new Response(WATCH_HTML)) => {
  const asked: string[] = []
  const response = await handleEmbedRequest(
    new Request(`https://ftube.fkn.app${path}`, { headers: { 'user-agent': userAgent } }),
    async () => new Response('the app'),
    async (input) => {
      asked.push(new Request(input).url)
      return page()
    },
  )
  return { status: response.status, text: await response.text(), asked, robots: response.headers.get('x-robots-tag') }
}

const tagOf = (text: string, tag: string) => new RegExp(`property="${tag}" content="([^"]*)"`).exec(text)?.[1]

describe('who gets a card', () => {
  it('is every program that makes one, with the title, the picture and its size, at the start of the page', async () => {
    for (const [name, userAgent] of Object.entries(READERS)) {
      const { status, text } = await ask('/watch?v=q4zQN5r-TZg', userAgent)
      expect(status, name).toBe(200)
      for (const tag of [
        'property="og:site_name" content="FTube"',
        'property="og:url" content="https://ftube.fkn.app/watch?v=q4zQN5r-TZg"',
        'property="og:title" content="Rockstar actually &amp; truly thought of this &#39;now&#39;.."',
        'property="og:description" content="This is &quot;GTA 6&quot; Gameplay"',
        'property="og:image" content="https://i.ytimg.com/vi/q4zQN5r-TZg/maxresdefault.jpg"',
        'property="og:image:width" content="1280"',
        'property="og:image:height" content="720"',
        'name="twitter:card" content="summary_large_image"',
      ]) expect(text.slice(0, 4_096), name).toContain(tag)
    }
  })

  it('is nobody who opens the link, in a browser inside a chat app either', async () => {
    for (const [name, userAgent] of [...Object.entries(PEOPLE), ['no name', '']]) {
      for (const path of ['/watch?v=q4zQN5r-TZg', '/party?v=q4zQN5r-TZg']) {
        expect(await ask(path, userAgent!), name).toEqual({ status: 200, text: 'the app', asked: [], robots: null })
      }
    }
  })

  it('is no search engine\'s to list', async () => {
    expect((await ask('/watch?v=q4zQN5r-TZg', READERS.Googlebot)).robots).toBe('noindex')
  })

  // Slack and Mastodon show what it says in place of the tags, and it has no picture
  it('hears of oEmbed only as Discord', async () => {
    for (const [name, userAgent] of Object.entries(READERS)) {
      expect((await ask('/watch?v=q4zQN5r-TZg', userAgent)).text.includes('json+oembed'), name).toBe(name === 'Discord')
    }
  })
})

describe('what a card says', () => {
  it('is never nothing, nor what YouTube says where it has nothing to say', async () => {
    for (const [title, description, shown] of [
      ['MyMix', '', 'MyMix'],
      ['MyMix', '<meta property="og:description" content="">', 'MyMix'],
      ['MyMix', '<meta property="og:description" content="Enjoy the videos and music you love, upload original content, and share it all">', 'MyMix'],
      // a list that nobody else may see
      ['undefined', '<meta property="og:description" content="undefined">', 'Playlist'],
    ]) {
      const { text } = await ask('/playlist?list=PL1', READERS.Telegram, () => new Response(`<meta property="og:title" content="${title}">${description}`))
      expect([tagOf(text, 'og:title'), tagOf(text, 'og:description')], description).toEqual([shown, 'Watch on FTube.'])
    }
  })
})

describe('public/_routes.json', () => {
  it('hands on every page that has a card, and no other', () => {
    const reached = (path: string) => routes.include.some(rule => rule.endsWith('*') ? path.startsWith(rule.slice(0, -1)) : path === rule)
    for (const path of ['/watch', '/watch/dQw4w9WgXcQ', '/v/dQw4w9WgXcQ', '/shorts/dQw4w9WgXcQ', '/live/dQw4w9WgXcQ', '/embed/dQw4w9WgXcQ', '/playlist',
      '/channel/UC123', '/c/BlenderGuru', '/user/BlenderGuru', '/@MKBHD', '/post/Ugkx123', '/clip/Ugkx123', '/party']) {
      expect(reached(path), path).toBe(true)
    }
    for (const path of ['/', '/results', '/hashtag/blender', '/settings', '/assets/index.js', '/sw.js']) expect(reached(path), path).toBe(false)
  })
})

describe("the card of FTube's front page", () => {
  it('says what the app says of itself, with its picture', () => {
    const app = JSON.parse(manifest)
    expect(tagOf(page, 'og:title')).toBe(app.name)
    expect(tagOf(page, 'og:description')).toBe(app.description)
    expect(app.icons.map(({ src }: { src: string }) => new URL(src, 'https://ftube.fkn.app').href)).toContain(tagOf(page, 'og:image'))
  })
})

describe("the card of a party's link", () => {
  it('is an invitation with the title and the picture of the video it names', async () => {
    const { status, text, asked } = await ask('/party?v=q4zQN5r-TZg', READERS['WhatsApp on Android'])
    expect(status).toBe(200)
    expect(tagOf(text, 'og:title')).toBe('Watch together: Rockstar actually &amp; truly thought of this &#39;now&#39;..')
    expect(tagOf(text, 'og:image')).toBe('https://i.ytimg.com/vi/q4zQN5r-TZg/maxresdefault.jpg')
    expect(tagOf(text, 'og:description')).toBe('Join the party on FTube.')
    expect(asked).toEqual(['https://www.youtube.com/watch?v=q4zQN5r-TZg'])
  })

  it("has FTube's own picture without a video, and where YouTube does not answer", async () => {
    for (const [path, requests] of [['/party', 0], ['/party?v=q4zQN5r-TZg', 2]] as const) {
      const { status, text, asked } = await ask(path, READERS.Discord, () => new Response('', { status: 429 }))
      expect(status, path).toBe(200)
      expect(tagOf(text, 'og:title'), path).toBe('Watch together')
      expect(tagOf(text, 'og:image'), path).toBe('https://ftube.fkn.app/icons/ftube-512.png')
      expect(tagOf(text, 'og:image:width'), path).toBe('512')
      expect(asked, path).toHaveLength(requests)
    }
    expect(manifest).toContain('/icons/ftube-512.png')
  })
})

describe('youtubeEmbedRedirect', () => {
  const mapUrl = (pathAndQuery: string) => youtubeEmbedRedirect(new URL(`https://youtube.fkn.app${pathAndQuery}`))

  it('maps watch routes and rewrites watch/:id and embed/:id', () => {
    expect(mapUrl('/watch?v=dQw4w9WgXcQ')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(mapUrl('/watch?v=dQw4w9WgXcQ&t=42s&list=PL123&index=2')).toBe(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123&index=2&t=42s',
    )
    expect(mapUrl('/watch?v=dQw4w9WgXcQ&start=30')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30')
    expect(mapUrl('/watch/?v=dQw4w9WgXcQ')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(mapUrl('/watch')).toBeUndefined()

    expect(mapUrl('/watch/dQw4w9WgXcQ?t=15s')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=15s')
    expect(mapUrl('/v/dQw4w9WgXcQ')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(mapUrl('/embed/dQw4w9WgXcQ?start=10')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10')
    expect(mapUrl('/embed/videoseries?list=PL123')).toBe('https://www.youtube.com/playlist?list=PL123')
    expect(mapUrl('/embed/videoseries')).toBeUndefined()
  })

  it('maps Shorts, live, and playlist routes', () => {
    expect(mapUrl('/shorts/y2Vqj-59Hqc')).toBe('https://www.youtube.com/shorts/y2Vqj-59Hqc')
    expect(mapUrl('/shorts/y2Vqj-59Hqc?t=5s')).toBe('https://www.youtube.com/shorts/y2Vqj-59Hqc?t=5s')
    expect(mapUrl('/shorts')).toBeUndefined()

    expect(mapUrl('/live/jfKfPfyJRdk')).toBe('https://www.youtube.com/live/jfKfPfyJRdk')
    expect(mapUrl('/live/jfKfPfyJRdk?start=12')).toBe('https://www.youtube.com/live/jfKfPfyJRdk?t=12')

    expect(mapUrl('/playlist?list=PL123')).toBe('https://www.youtube.com/playlist?list=PL123')
    expect(mapUrl('/playlist')).toBeUndefined()
  })

  it('maps channels, posts, and clips', () => {
    expect(mapUrl('/@MKBHD')).toBe('https://www.youtube.com/@MKBHD')
    expect(mapUrl('/@MKBHD/videos')).toBe('https://www.youtube.com/@MKBHD/videos')
    expect(mapUrl('/@MKBHD?tab=PLAYLISTS')).toBe('https://www.youtube.com/@MKBHD/playlists')
    expect(mapUrl('/channel/UC123')).toBe('https://www.youtube.com/channel/UC123')
    expect(mapUrl('/channel/UC123/shorts')).toBe('https://www.youtube.com/channel/UC123/shorts')
    expect(mapUrl('/c/BlenderGuru')).toBe('https://www.youtube.com/c/BlenderGuru')
    expect(mapUrl('/user/BlenderGuru')).toBe('https://www.youtube.com/user/BlenderGuru')

    expect(mapUrl('/post/Ugkx123')).toBe('https://www.youtube.com/post/Ugkx123')
    expect(mapUrl('/clip/Ugkx123')).toBe('https://www.youtube.com/clip/Ugkx123')
  })

  it('returns undefined for app-only and static routes, and for those that YouTube has no title or picture for', () => {
    for (const path of [
      '/results?search_query=blender+guru',
      '/search/blender%20guru',
      '/hashtag/blender',
      '/gaming',
      '/',
      '/settings',
      '/privacy',
      '/party',
      '/account',
      '/signin',
      '/feed/subscriptions',
      '/assets/app.js',
      '/unknown',
    ]) {
      expect(mapUrl(path)).toBeUndefined()
    }
  })

  it('keeps malformed and adversarial paths strictly on https://www.youtube.com or undefined', () => {
    expect(mapUrl('//evil.com/watch?v=1')).toBeUndefined()
    const malformed = mapUrl('/@%E0%A4%A')
    if (malformed !== undefined) {
      expect(new URL(malformed).origin).toBe('https://www.youtube.com')
    }
  })
})

describe('extractYoutubeMeta', () => {
  it('extracts watch metadata regardless of attribute order, decodes entities, and rewrites author URL', () => {
    const meta = extractYoutubeMeta(WATCH_HTML, 'https://youtube.fkn.app')
    expect(meta).toEqual({
      title: 'Rockstar actually & truly thought of this \'now\'..',
      description: 'This is "GTA 6" Gameplay',
      image: 'https://i.ytimg.com/vi/q4zQN5r-TZg/maxresdefault.jpg',
      imageWidth: '1280',
      imageHeight: '720',
      ogType: 'video.other',
      twitterCard: 'summary_large_image',
      authorName: 'Muaxh03 & Friends',
      authorUrl: 'https://youtube.fkn.app/@muaxh03',
      datePublished: '2026-11-18T05:27:54-08:00',
    })
  })

  it('normalizes twitter:card="player" to summary_large_image on Shorts and live pages', () => {
    const meta = extractYoutubeMeta(SHORTS_HTML, 'https://youtube.fkn.app')
    expect(meta?.twitterCard).toBe('summary_large_image')
    expect(meta?.title).toBe('Refuse To Give Up🔥')
    expect(meta?.authorUrl).toBe('https://youtube.fkn.app/@ZenMindset-xe')
  })

  it('omits author fields on channel profile pages to avoid duplicating the channel name', () => {
    const meta = extractYoutubeMeta(CHANNEL_HTML, 'https://youtube.fkn.app')
    expect(meta).toEqual({
      title: 'Marques Brownlee',
      description: 'Tech videos',
      image: 'https://yt3.googleusercontent.com/mkbhd.jpg',
      imageWidth: '900',
      imageHeight: '900',
      ogType: 'profile',
      twitterCard: 'summary',
    })
  })

  it('rejects consent interstitials and generic YouTube home titles', () => {
    expect(extractYoutubeMeta('<title>Before you continue to YouTube</title>', 'https://youtube.fkn.app')).toBeUndefined()
    expect(extractYoutubeMeta('<title>YouTube</title><meta property="og:title" content="YouTube">', 'https://youtube.fkn.app')).toBeUndefined()
  })
})

describe('renderEmbedHtml', () => {
  it('renders FTube-branded Open Graph, oEmbed link, and publish date without theme-color or YouTube site_name', () => {
    const meta: EmbedMeta = {
      title: 'Rockstar actually thought of this..',
      description: 'This is GTA 6 Gameplay',
      image: 'https://i.ytimg.com/vi/q4zQN5r-TZg/maxresdefault.jpg',
      imageWidth: '1280',
      imageHeight: '720',
      ogType: 'video.other',
      twitterCard: 'summary_large_image',
      authorName: 'Muaxh03',
      authorUrl: 'https://youtube.fkn.app/@muaxh03',
      datePublished: '2026-11-18T05:27:54-08:00',
    }
    const html = renderEmbedHtml(meta, new URL('https://youtube.fkn.app/watch?v=q4zQN5r-TZg'), true)
    expect(html).toContain('<title>Rockstar actually thought of this.. - FTube</title>')
    expect(html).toContain('<meta property="og:site_name" content="FTube">')
    expect(html).toContain('<meta property="og:url" content="https://youtube.fkn.app/watch?v=q4zQN5r-TZg">')
    expect(html).toContain('<meta itemprop="datePublished" content="2026-11-18T05:27:54-08:00">')
    expect(html).toContain('application/json+oembed')
    expect(html).toContain('https://youtube.fkn.app/__oembed?')
    expect(html).not.toContain('theme-color')
    expect(html).not.toContain('YouTube')
  })

  it('omits the oEmbed link when authorName is absent', () => {
    const html = renderEmbedHtml(
      {
        title: 'Marques Brownlee',
        ogType: 'profile',
        twitterCard: 'summary',
      },
      new URL('https://youtube.fkn.app/@MKBHD'),
      true,
    )
    expect(html).not.toContain('oembed')
    expect(html).toContain('<meta property="og:site_name" content="FTube">')
  })
})

describe('handleOembedRequest', () => {
  it('returns provider_name FTube with same-origin author_url and strips external author_url', async () => {
    const valid = handleOembedRequest(
      new URL('https://youtube.fkn.app/__oembed?title=Test&author_name=Muaxh03&author_url=https%3A%2F%2Fyoutube.fkn.app%2F%40muaxh03'),
    )
    expect(valid.status).toBe(200)
    expect(valid.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(await valid.json()).toEqual({
      version: '1.0',
      type: 'link',
      provider_name: 'FTube',
      provider_url: 'https://youtube.fkn.app/',
      title: 'Test',
      author_name: 'Muaxh03',
      author_url: 'https://youtube.fkn.app/@muaxh03',
    })

    const external = handleOembedRequest(
      new URL('https://youtube.fkn.app/__oembed?author_name=Muaxh03&author_url=https%3A%2F%2Fevil.example%2F%40x'),
    )
    expect(await external.json()).toEqual({
      version: '1.0',
      type: 'link',
      provider_name: 'FTube',
      provider_url: 'https://youtube.fkn.app/',
      author_name: 'Muaxh03',
    })
  })
})

describe('handleEmbedRequest and onRequest', () => {
  const DISCORD_UA = 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)'

  it('serves 200 FTube embed HTML on Discordbot GET/HEAD without caching across User-Agents', async () => {
    const fetchMock = vi.fn(async () => new Response(WATCH_HTML, { status: 200 }))
    for (const method of ['GET', 'HEAD'] as const) {
      const next = vi.fn(async () => new Response('app'))
      const response = await handleEmbedRequest(
        new Request('https://youtube.fkn.app/watch?v=q4zQN5r-TZg', {
          method,
          headers: { 'user-agent': DISCORD_UA },
        }),
        next,
        fetchMock,
      )
      expect(next).not.toHaveBeenCalled()
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(response.headers.get('vary')).toBe('User-Agent')
      const body = await response.text()
      if (method === 'HEAD') {
        expect(body).toBe('')
      } else {
        expect(body).toContain('<meta property="og:site_name" content="FTube">')
        expect(body).toContain('https://youtube.fkn.app/__oembed?')
      }
    }
  })

  it('falls back to YouTube oEmbed when HTML fetch fails or returns consent page', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const targetUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (targetUrl.startsWith('https://www.youtube.com/oembed')) {
        return new Response(
          JSON.stringify({
            title: 'Fallback Video',
            author_name: 'Muaxh03',
            author_url: 'https://www.youtube.com/@muaxh03',
            thumbnail_url: 'https://i.ytimg.com/vi/q4zQN5r-TZg/hqdefault.jpg',
            thumbnail_width: 480,
            thumbnail_height: 360,
          }),
          { status: 200 },
        )
      }
      return new Response('<title>Before you continue to YouTube</title>', { status: 200 })
    })

    const next = vi.fn(async () => new Response('app'))
    const response = await handleEmbedRequest(
      new Request('https://youtube.fkn.app/watch?v=q4zQN5r-TZg', {
        method: 'GET',
        headers: { 'user-agent': DISCORD_UA },
      }),
      next,
      fetchMock,
    )
    expect(next).not.toHaveBeenCalled()
    expect(response.status).toBe(200)
    const body = await response.text()
    expect(body).toContain('<meta property="og:site_name" content="FTube">')
    expect(body).toContain('<meta property="og:title" content="Fallback Video">')
    expect(body).toContain('author_name=Muaxh03')
  })

  it('falls back to 302 redirect when both upstream HTML and oEmbed fail', async () => {
    const fetchMock = vi.fn(async () => new Response('blocked', { status: 429 }))
    const next = vi.fn(async () => new Response('app'))
    const response = await handleEmbedRequest(
      new Request('https://youtube.fkn.app/watch?v=q4zQN5r-TZg', {
        method: 'GET',
        headers: { 'user-agent': DISCORD_UA },
      }),
      next,
      fetchMock,
    )
    expect(next).not.toHaveBeenCalled()
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('https://www.youtube.com/watch?v=q4zQN5r-TZg')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('vary')).toBe('User-Agent')
  })

  it('serves /__oembed for GET/HEAD with any User-Agent and returns 405 on POST', async () => {
    const next = vi.fn(async () => new Response('app'))
    const getResp = await onRequest({
      request: new Request('https://youtube.fkn.app/__oembed?author_name=Muaxh03'),
      next,
      env: {},
    })
    expect(next).not.toHaveBeenCalled()
    expect(getResp.status).toBe(200)
    expect(getResp.headers.get('cache-control')).toBe('no-store')
    expect(await getResp.json()).toMatchObject({ provider_name: 'FTube', author_name: 'Muaxh03' })

    const headResp = await onRequest({
      request: new Request('https://youtube.fkn.app/__oembed?author_name=Muaxh03', { method: 'HEAD' }),
      next,
      env: {},
    })
    expect(headResp.status).toBe(200)
    expect(headResp.headers.get('cache-control')).toBe('no-store')
    expect(await headResp.text()).toBe('')

    const postResp = await onRequest({
      request: new Request('https://youtube.fkn.app/__oembed', { method: 'POST' }),
      next,
      env: {},
    })
    expect(postResp.status).toBe(405)
  })

  it('passes through normal browsers, non-GET/HEAD requests, and app-only routes', async () => {
    const browserNext = vi.fn(async () => new Response('app-html', { status: 200 }))
    const browserResponse = await onRequest({
      request: new Request('https://youtube.fkn.app/watch?v=q4zQN5r-TZg', {
        method: 'GET',
        headers: { 'user-agent': 'Mozilla/5.0 Chrome/130.0.0.0' },
      }),
      next: browserNext,
      env: {},
    })
    expect(browserNext).toHaveBeenCalledTimes(1)
    expect(await browserResponse.text()).toBe('app-html')

    const postNext = vi.fn(async () => new Response('method-passthrough', { status: 405 }))
    await onRequest({
      request: new Request('https://youtube.fkn.app/watch?v=q4zQN5r-TZg', {
        method: 'POST',
        headers: { 'user-agent': DISCORD_UA },
      }),
      next: postNext,
      env: {},
    })
    expect(postNext).toHaveBeenCalledTimes(1)

    for (const path of ['/', '/privacy']) {
      const appNext = vi.fn(async () => new Response('page', { status: 200 }))
      await onRequest({
        request: new Request(`https://youtube.fkn.app${path}`, {
          method: 'GET',
          headers: { 'user-agent': DISCORD_UA },
        }),
        next: appNext,
        env: {},
      })
      expect(appNext).toHaveBeenCalledTimes(1)
    }
  })
})

describe('an embed that waits for a press', () => {
  const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'

  /** The address that a request for `path` goes on to. */
  const goesOnTo = async (path: string, headers: Record<string, string> = {}) => {
    const request = new Request(`https://ftube.fkn.app${path}`, { headers: { 'user-agent': CHROME, 'sec-fetch-dest': 'iframe', ...headers } })
    const next = vi.fn(async (_request?: Request) => new Response('page'))
    await onRequest({ request, next, env: {} })
    const [other = request] = next.mock.calls[0]!
    return { path: other.url.replace('https://ftube.fkn.app', ''), etag: other.headers.get('if-none-match') }
  }

  it('gets a page of its own in a frame, where the browser can have it already', async () => {
    const light = { path: '/embed-idle', etag: '"seen"' }
    for (const path of ['/embed/aqz-KE-bpKQ', '/embed/aqz-KE-bpKQ?enablejsapi=1', '/embed?v=aqz-KE-bpKQ', '/embed/videoseries?list=PLTEST1']) {
      expect(await goesOnTo(path, { 'if-none-match': '"seen"' })).toEqual(light)
    }
  })

  it('gets the app\'s where it plays by itself, and so does one that is opened alone or by a browser that does not say', async () => {
    for (const path of ['/embed/aqz-KE-bpKQ?autoplay=1', '/embed/aqz-KE-bpKQ?ui=0', '/watch?v=aqz-KE-bpKQ']) {
      expect((await goesOnTo(path)).path).toBe(path)
    }
    for (const dest of ['document', '']) {
      expect((await goesOnTo('/embed/aqz-KE-bpKQ', { 'sec-fetch-dest': dest })).path).toBe('/embed/aqz-KE-bpKQ')
    }
  })

  it('is asked about on every address that Pages runs the function for', () => {
    expect(routes.include).toEqual(expect.arrayContaining(['/embed', '/embed/*']))
  })
})

describe('/oembed endpoint', () => {
  it('returns YouTube-compatible oEmbed JSON with FTube iframe html for FTube and YouTube URLs', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      title: 'Rick Astley & Friends',
      author_name: 'Rick Astley',
      author_url: 'https://www.youtube.com/@RickAstley',
      thumbnail_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
      thumbnail_width: 480,
      thumbnail_height: 360,
    }), { status: 200 }))

    const response = await handleEmbedRequest(
      new Request('https://youtube.fkn.app/oembed?url=https%3A%2F%2Fyoutube.fkn.app%2Fwatch%3Fv%3DdQw4w9WgXcQ&maxwidth=400&format=json'),
      async () => new Response('next'),
      fetchMock,
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('access-control-allow-origin')).toBe('*')
    expect(response.headers.get('cache-control')).toBe('public, max-age=300')
    const data = await response.json() as Record<string, unknown>
    expect(data).toMatchObject({
      version: '1.0',
      type: 'video',
      provider_name: 'FTube',
      provider_url: 'https://youtube.fkn.app',
      title: 'Rick Astley & Friends',
      author_name: 'Rick Astley',
      author_url: 'https://youtube.fkn.app/@RickAstley',
      width: 400,
      height: 225,
    })
    expect(data.html).toContain('src="https://youtube.fkn.app/embed/dQw4w9WgXcQ"')
    expect(data.html).toContain('width="400" height="225"')

    const nocookie = await handleStandardOembedRequest(
      new URL('https://youtube.fkn.app/oembed?url=https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'),
      'GET',
      fetchMock,
    )
    expect(nocookie.status).toBe(200)
    const old = await handleStandardOembedRequest(new URL('https://youtube.fkn.app/oembed?url=https://ftube.fkn.app/v/dQw4w9WgXcQ'), 'GET', fetchMock)
    expect(old.status).toBe(200)
    const music = await handleStandardOembedRequest(
      new URL('https://youtube.fkn.app/oembed?url=https://music.youtube.com/watch?v=dQw4w9WgXcQ'),
      'GET',
      fetchMock,
    )
    expect(music.status).toBe(200)
  })

  it('rejects missing/bad URLs, supports HEAD and youtu.be URLs, maps 401/404, and rejects non-json formats with 501', async () => {
    const missing = await handleStandardOembedRequest(new URL('https://youtube.fkn.app/oembed'), 'GET')
    expect(missing.status).toBe(400)

    const unsupported = await handleStandardOembedRequest(new URL('https://youtube.fkn.app/oembed?url=https://evil.example/watch?v=abc'), 'GET')
    expect(unsupported.status).toBe(404)

    const xml = await handleStandardOembedRequest(new URL('https://youtube.fkn.app/oembed?url=https://youtube.fkn.app/watch?v=dQw4w9WgXcQ&format=xml'), 'GET')
    expect(xml.status).toBe(501)

    const head = await handleStandardOembedRequest(new URL('https://youtube.fkn.app/oembed?url=https://youtu.be/dQw4w9WgXcQ'), 'HEAD')
    expect(head.status).toBe(200)
    expect(await head.text()).toBe('')

    const unauthorized = await handleStandardOembedRequest(
      new URL('https://youtube.fkn.app/oembed?url=https://www.youtube.com/embed/blocked'),
      'GET',
      async () => new Response(null, { status: 401 }),
    )
    expect(unauthorized.status).toBe(401)

    const notFound = await handleStandardOembedRequest(
      new URL('https://youtube.fkn.app/oembed?url=https://www.youtube.com/embed/nonexistent'),
      'GET',
      async () => new Response(null, { status: 404 }),
    )
    expect(notFound.status).toBe(404)
  })

  it('serves ftube.fkn.app equivalently for Discordbot, /__oembed, and cross-origin /oembed discovery', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const targetUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (targetUrl.startsWith('https://www.youtube.com/oembed')) {
        return new Response(JSON.stringify({
          title: 'Rick Astley & Friends',
          author_name: 'Rick Astley',
          author_url: 'https://www.youtube.com/@RickAstley',
          thumbnail_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
          thumbnail_width: 480,
          thumbnail_height: 360,
        }), { status: 200 })
      }
      return new Response(WATCH_HTML, { status: 200 })
    })

    const next = vi.fn(async () => new Response('app'))
    const botResp = await handleEmbedRequest(
      new Request('https://ftube.fkn.app/watch?v=q4zQN5r-TZg', {
        method: 'GET',
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)' },
      }),
      next,
      fetchMock,
    )
    expect(next).not.toHaveBeenCalled()
    expect(botResp.status).toBe(200)
    const botHtml = await botResp.text()
    expect(botHtml).toContain('<meta property="og:url" content="https://ftube.fkn.app/watch?v=q4zQN5r-TZg">')
    expect(botHtml).toContain('https://ftube.fkn.app/__oembed?')

    const oembedSelf = await onRequest({
      request: new Request('https://ftube.fkn.app/__oembed?title=Test&author_name=Muaxh03&author_url=https%3A%2F%2Fftube.fkn.app%2F%40muaxh03'),
      next,
      env: {},
    })
    expect(await oembedSelf.json()).toEqual({
      version: '1.0',
      type: 'link',
      provider_name: 'FTube',
      provider_url: 'https://ftube.fkn.app/',
      title: 'Test',
      author_name: 'Muaxh03',
      author_url: 'https://ftube.fkn.app/@muaxh03',
    })

    const fromPrimaryReadingPrimary = await handleEmbedRequest(
      new Request('https://ftube.fkn.app/oembed?url=https%3A%2F%2Fftube.fkn.app%2Fwatch%3Fv%3DdQw4w9WgXcQ'),
      next,
      fetchMock,
    )
    expect(fromPrimaryReadingPrimary.status).toBe(200)
    expect(await fromPrimaryReadingPrimary.json()).toMatchObject({
      provider_name: 'FTube',
      provider_url: 'https://ftube.fkn.app',
      author_url: 'https://ftube.fkn.app/@RickAstley',
    })

    const fromPrimaryReadingShare = await handleEmbedRequest(
      new Request('https://ftube.fkn.app/oembed?url=https%3A%2F%2Fyoutube.fkn.app%2Fwatch%3Fv%3DdQw4w9WgXcQ'),
      next,
      fetchMock,
    )
    expect(fromPrimaryReadingShare.status).toBe(200)

    const fromShareReadingPrimary = await handleEmbedRequest(
      new Request('https://youtube.fkn.app/oembed?url=https%3A%2F%2Fftube.fkn.app%2Fwatch%3Fv%3DdQw4w9WgXcQ'),
      next,
      fetchMock,
    )
    expect(fromShareReadingPrimary.status).toBe(200)
    expect(await fromShareReadingPrimary.json()).toMatchObject({
      provider_name: 'FTube',
      provider_url: 'https://youtube.fkn.app',
    })
  })
})
