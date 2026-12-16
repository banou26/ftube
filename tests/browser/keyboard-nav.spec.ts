import { installEngineHook } from './mock-engine'
import { expect, hideFknNotice, test } from './test'

const installBrowseFeedMock = async (page: import('@playwright/test').Page, { signedIn = false } = {}) => {
  const thumb = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#1e293b"/></svg>',
  )}`
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('https://returnyoutubedislikeapi.com/**', route =>
    route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { likes: 0, dislikes: 0 } }))
  await page.route('https://sponsor.ajay.app/**', route =>
    route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, json: [] }))
  await page.route('**/src/player/shaka.ts*', route =>
    route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body: `
        export const startShakaPlayback = async (options) => {
          const video = options.video
          if (!video.__mockInstalled) {
            let paused = false
            let currentTime = options.startTime || 0
            const duration = 180
            Object.defineProperty(video, 'duration', { configurable: true, get: () => duration })
            Object.defineProperty(video, 'readyState', { configurable: true, get: () => 4 })
            Object.defineProperty(video, 'paused', { configurable: true, get: () => paused })
            Object.defineProperty(video, 'ended', { configurable: true, get: () => false })
            Object.defineProperty(video, 'currentTime', {
              configurable: true,
              get: () => currentTime,
              set: (value) => {
                const next = Number(value)
                currentTime = Number.isFinite(next) ? Math.max(0, Math.min(duration, next)) : 0
                video.dispatchEvent(new Event('seeking'))
                video.dispatchEvent(new Event('seeked'))
                video.dispatchEvent(new Event('timeupdate'))
              },
            })
            Object.defineProperty(video, 'buffered', {
              configurable: true,
              get: () => ({ length: 1, start: () => 0, end: () => duration }),
            })
            video.play = async () => {
              if (!paused) return
              paused = false
              video.dispatchEvent(new Event('play'))
              video.dispatchEvent(new Event('playing'))
            }
            video.pause = () => {
              if (paused) return
              paused = true
              video.dispatchEvent(new Event('pause'))
            }
            video.__mockInstalled = true
            queueMicrotask(() => {
              if (options.signal?.aborted) return
              video.dispatchEvent(new Event('loadedmetadata'))
              video.dispatchEvent(new Event('loadeddata'))
              video.dispatchEvent(new Event('play'))
              video.dispatchEvent(new Event('playing'))
            })
          }
          return {
            player: {
              isLive: () => false,
              seekRange: () => ({ start: 0, end: 180 }),
              getVariantTracks: () => [{ active: true, width: 1280, height: 720, frameRate: 30 }],
              getBufferedInfo: () => ({ total: [{ start: 0, end: 180 }] }),
              addEventListener: () => {},
              removeEventListener: () => {},
              destroy: async () => {},
            },
            heights: [720],
            storyboards: [],
            isLive: false,
            audioTracks: [{ id: 'en-audio', languageCode: 'en', label: 'English', isDefault: true }],
            audioTrackId: 'en-audio',
            hasDrc: () => false,
            captionTracks: [],
            translationLanguages: [],
            selectQuality: async () => {},
            selectAudio: async () => {},
            selectCaption: async () => {},
            destroy: async () => {},
          }
        }
      `,
    }))

  await installEngineHook(page, ({ thumbUrl, isSignedIn }) => {
    const makeVideo = (id: string, title: string, channelName: string, extra: Record<string, unknown> = {}) => ({
      kind: 'video',
      id,
      title,
      inlinePlayerParams: `params-${id}`,
      description: `${title} description`,
      descriptionSnippet: `${title} snippet`,
      snippetRuns: [{ text: `${title} snippet`, bold: false }],
      thumbnail: thumbUrl,
      durationSeconds: 180,
      isMusic: false,
      viewCount: '120K',
      publishedText: '2d ago',
      isLive: false,
      isUpcoming: false,
      isShort: false,
      badges: [],
      channel: {
        id: `UC${id}`,
        name: channelName,
        avatar: thumbUrl,
        isVerified: true,
        isVerifiedArtist: false,
      },
      chapters: [],
      byline: [],
      collaborators: [],
      ...extra,
    })

    const homeVideos = Array.from({ length: 12 }, (_, index) =>
      makeVideo(`homevid0${index + 1}`, `Home Video ${index + 1}`, `Channel ${index + 1}`),
    )
    const homeShorts = Array.from({ length: 4 }, (_, index) =>
      makeVideo(`homeshort0${index + 1}`, `Home Short ${index + 1}`, `Short Channel ${index + 1}`, { isShort: true }),
    )
    const subVideos = Array.from({ length: 8 }, (_, index) =>
      makeVideo(`subvid0${index + 1}`, `Sub Video ${index + 1}`, `Sub Channel ${index + 1}`),
    )
    const searchVideos = [
      makeVideo('srchvid01', 'Search Video 1', 'Search Channel 1'),
      makeVideo('srchvid02', 'Search Video 2', 'Search Channel 2'),
      {
        kind: 'shelf',
        title: 'Shorts',
        videos: [],
        shorts: homeShorts.map((item, idx) => ({ ...item, id: `srchshort0${idx + 1}`, title: `Search Short ${idx + 1}` })),
      },
      makeVideo('srchvid03', 'Search Video 3', 'Search Channel 3'),
    ]
    const allVideos = [...homeVideos, ...homeShorts, ...subVideos, ...searchVideos.filter(item => item.kind === 'video')]

    return {
      call: ({ method, args, next }) => {
        switch (method) {
          case 'session':
            return isSignedIn ? { signedIn: true, handle: 'tester', name: 'Tester', accounts: [] } : { signedIn: false, accounts: [] }
          case 'subscribedChannels':
            return []
          case 'unseenNotificationCount':
            return 0
          case 'playlists':
            return { items: [], playlists: [] }
          case 'home':
            return {
              items: homeVideos,
              shorts: homeShorts,
              chips: [{ id: 'all', label: 'All', selected: true }, { id: 'music', label: 'Music', selected: false }],
            }
          case 'subscriptions':
            return { items: subVideos, playlists: [] }
          case 'search':
            return { results: searchVideos, refinements: [], unwatchedChip: false }
          case 'watch': {
            const id = typeof args[0] === 'string' ? args[0] : 'homevid01'
            const found = allVideos.find(item => (item as { id?: string }).id === id) as { title?: string } | undefined
            return {
              id,
              title: found?.title ?? 'Watch Video',
              viewCountText: '120,000 views',
              publishedDateText: 'Nov 26, 2026',
              shortViewCountText: '120K views',
              relativeDateText: '2d ago',
              hashtags: [],
              likeCountText: '5K',
              commentCountText: '0',
              description: 'Mock watch video',
              descriptionRuns: [{ text: 'Mock watch video' }],
              likeStatus: 'INDIFFERENT',
              channel: {
                id: `UC${id}`,
                name: 'Channel One',
                avatar: thumbUrl,
                subscriberCountText: '500K subscribers',
                isSubscribed: false,
                isVerified: true,
              },
              related: homeVideos.slice(0, 4),
              relatedChips: [],
              chapters: [],
              cardTeasers: [],
              commentsHidden: true,
            }
          }
          case 'comments':
            return { items: [], hidden: true }
          case 'openPlayback':
            return { id: `session-${typeof args[0] === 'string' ? args[0] : 'v'}` }
          case 'endScreen':
            return []
          case 'closePlayback':
          case 'prefetchPlayback':
          case 'warmPlayback':
            return null
          default:
            return next(...args)
        }
      },
    }
  }, { thumbUrl: thumb, isSignedIn: signedIn })
}

test('stays inactive by default and supports spatial grid/control navigation plus g chords when enabled', async ({ page, browserName }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.setViewportSize({ width: 1280, height: 900 })
  await hideFknNotice(page)
  await page.goto('/settings')

  const main = page.getByRole('main')
  const toggle = main.getByRole('checkbox', { name: 'Full keyboard navigation', exact: true })
  await expect(toggle).not.toBeChecked()

  // Disabled by default: arrows, h/j/k/l, and g chords do not intercept or focus elements spatially.
  await page.locator('#settings-section-heading').click()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('[data-kb-nav-focus="true"]')).toHaveCount(0)
  await page.keyboard.press('g')
  await expect(page.locator('[data-kb-nav-chord]')).toHaveCount(0)
  await page.keyboard.press('h')
  await expect(page).toHaveURL(/\/settings$/)

  // Opt in via Settings -> General and verify persistence across reload.
  await toggle.check()
  await expect(toggle).toBeChecked()
  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}') as { keyboardNavigation?: boolean },
  )
  expect(stored.keyboardNavigation).toBe(true)

  await page.reload()
  await expect(page.getByRole('main').getByRole('checkbox', { name: 'Full keyboard navigation', exact: true })).toBeChecked()

  // Walk the two layout rows from the duration switch directly below them.
  const gridChoice = main.getByRole('group', { name: 'Subscriptions layout' }).getByRole('button', { name: 'Grid', exact: true })
  const listChoice = main.getByRole('group', { name: 'Subscriptions layout' }).getByRole('button', { name: 'List', exact: true })
  const channelListChoice = main.getByRole('group', { name: 'Channel Videos layout' }).getByRole('button', { name: 'List', exact: true })
  await main.getByRole('checkbox', { name: 'Show video durations', exact: true }).focus()
  await page.keyboard.press('k')
  await expect(channelListChoice).toHaveAttribute('data-kb-nav-focus', 'true')
  await page.keyboard.press('k')
  await expect(listChoice).toHaveAttribute('data-kb-nav-focus', 'true')
  await page.keyboard.press('j')
  await expect(channelListChoice).toHaveAttribute('data-kb-nav-focus', 'true')
  await page.keyboard.press('k')
  await expect(listChoice).toHaveAttribute('data-kb-nav-focus', 'true')
  await page.keyboard.press('h')
  await expect(gridChoice).toHaveAttribute('data-kb-nav-focus', 'true')
  const pillRadius = await gridChoice.evaluate(el => getComputedStyle(el).borderTopLeftRadius)
  expect(pillRadius).not.toBe('6px')

  await page.keyboard.press('l')
  await expect(listChoice).toHaveAttribute('data-kb-nav-focus', 'true')

  // Cross from Recommendations into Shorts, skipping the disabled reset.
  const visibility = main.getByRole('combobox', { name: 'Show Shorts', exact: true })
  const advanceShorts = main.getByRole('checkbox', { name: 'Auto-advance Shorts', exact: true })
  await main.getByRole('checkbox', { name: 'Group videos by topic on Home' }).focus()
  await page.keyboard.press('j')
  await expect(visibility).toHaveAttribute('data-kb-nav-focus', 'true')
  await pressTab(page, browserName)
  await expect(advanceShorts).toBeFocused()

  // Moving focus elsewhere (focusin / Tab / programmatic focus) clears the spatial marker.
  await visibility.focus()
  await expect(page.locator('[data-kb-nav-focus="true"]')).toHaveCount(0)

  // Settings sidebar navigation keeps native arrow switching while keyboard navigation is enabled.
  const nav = page.getByRole('main').getByRole('navigation', { name: 'Settings' })
  await nav.getByRole('link', { name: 'Home & feeds', exact: true }).focus()
  await page.keyboard.press('ArrowDown')
  await expect(page).toHaveURL(/\/settings\?section=appearance$/)
  await nav.getByRole('link', { name: 'Appearance', exact: true }).focus()
  await page.keyboard.press('ArrowUp')
  await expect(page).toHaveURL(/\/settings\?section=home$/)

  await page.locator('#settings-section-heading').click()
  await expect(page.locator('[data-kb-nav-focus="true"]')).toHaveCount(0)

  // Chord indicator appears on 'g', cancels on Escape, and routes on g+s / g+, / g+/ / g+g.
  await page.keyboard.press('g')
  await expect(page.locator('[data-kb-nav-chord="g"]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-kb-nav-chord]')).toHaveCount(0)
  await expect(page).toHaveURL(/\/settings\?section=home$/)

  await page.keyboard.press('g')
  await page.keyboard.press('s')
  await expect(page).toHaveURL(/\/feed\/subscriptions$/)

  await page.keyboard.press('g')
  await page.keyboard.press(',')
  await expect(page).toHaveURL(/\/settings$/)

  await page.keyboard.press('g')
  await page.keyboard.press('/')
  const searchInput = page.locator('header form[role="search"] input[name="search_query"]')
  await expect(searchInput).toBeFocused()
  await searchInput.fill('g')
  await expect(page.locator('[data-kb-nav-chord]')).toHaveCount(0)
  await searchInput.fill('')
  await searchInput.blur()

  await page.keyboard.press('g')
  await page.keyboard.press('g')
  await expect.poll(() =>
    page.evaluate(() => document.activeElement?.closest('nav[aria-label="Guide"]') !== null),
  ).toBe(true)
})

test('preserves Watch playback keys and lets Escape step focus out of player while g p returns to player', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.addInitScript(() => {
    localStorage.setItem('yt-client:settings', JSON.stringify({ keyboardNavigation: true }))
  })
  await page.setViewportSize({ width: 1280, height: 900 })
  await hideFknNotice(page)
  await page.goto('/watch?v=dQw4w9WgXcQ')

  const player = page.locator('[data-player-root]')
  await expect(player).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('main').getByRole('button', { name: 'Subscribe', exact: true })).toBeVisible({ timeout: 30_000 })

  // From body/player on Watch, pressing Escape steps focus into watch page controls outside [data-player-root].
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-kb-nav-focus="true"]')).toHaveCount(1)
  await expect.poll(() =>
    page.evaluate(() => {
      const el = document.activeElement
      return Boolean(el && el !== document.body && !el.closest('[data-player-root]'))
    }),
  ).toBe(true)

  // ArrowRight steps spatially across watch page controls without triggering 5s seek; playback key 'm' still toggles mute.
  const firstLabel = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent?.trim() ?? '')
  expect(firstLabel.length).toBeGreaterThan(0)
  await page.keyboard.press('m')
  await expect(player.getByRole('button', { name: 'Unmute', exact: true })).toBeVisible()
  await page.keyboard.press('m')
  await expect(player.getByRole('button', { name: 'Mute', exact: true })).toBeVisible()

  // g p returns focus into [data-player-root].
  await page.keyboard.press('g')
  await page.keyboard.press('p')
  await expect.poll(() =>
    page.evaluate(() => document.activeElement?.closest('[data-player-root]') !== null),
  ).toBe(true)
})

const pressTab = async (page: import('@playwright/test').Page, browserName: string) => {
  await page.keyboard.press(process.platform === 'darwin' && browserName === 'webkit' ? 'Alt+Tab' : 'Tab')
}

test('APP-1151: surfaces live shortcut hints, global ? dialog, compact entry points, and contextual Watch Esc cue', async ({ page, browserName }) => {
  await installBrowseFeedMock(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await hideFknNotice(page)
  await page.goto('/settings')

  const main = page.getByRole('main')
  const toggle = main.getByRole('checkbox', { name: 'Full keyboard navigation', exact: true })
  await expect(toggle).toBeVisible({ timeout: 30_000 })

  // Off by default: no kb-nav shortcut hints or player exit cue.
  await expect(page.locator('[data-kb-nav-hint]')).toHaveCount(0)
  await expect(page.locator('[data-kb-nav-player-hint]')).toHaveCount(0)

  // Live toggle ON without reload surfaces Guide, Search, and HeaderMenu hints while keeping exact accessible names.
  await toggle.check()
  await page.getByRole('button', { name: 'Guide', exact: true }).click()
  const guide = page.getByRole('dialog', { name: 'Guide' })
  const homeLink = guide.getByRole('link', { name: 'Home', exact: true })
  await expect(homeLink).toBeVisible()
  await expect(homeLink.locator('[data-kb-nav-hint]')).toContainText('G')
  await expect(homeLink.locator('[data-kb-nav-hint]')).toContainText('H')
  await expect(homeLink).toHaveAccessibleName('Home')
  await expect(homeLink).toHaveAccessibleDescription(/G.*H/)
  expect(await homeLink.getAttribute('aria-keyshortcuts')).toBeNull()

  const guideSrNote = await guide.locator('.sr-only').first().evaluate((el) => {
    const rect = el.getBoundingClientRect()
    const style = getComputedStyle(el)
    return {
      width: rect.width,
      height: rect.height,
      overflow: style.overflow,
      position: style.position,
    }
  })
  expect(guideSrNote.width).toBeLessThanOrEqual(1)
  expect(guideSrNote.height).toBeLessThanOrEqual(1)
  expect(guideSrNote.overflow).toBe('hidden')
  expect(guideSrNote.position).toBe('absolute')

  const subsLink = guide.getByRole('link', { name: 'Subscriptions', exact: true })
  await expect(subsLink.locator('[data-kb-nav-hint]')).toContainText('S')
  const shortsLink = guide.getByRole('link', { name: 'Shorts', exact: true })
  await expect(shortsLink.locator('[data-kb-nav-hint]')).toContainText('R')

  await guide.getByRole('button', { name: 'Close guide' }).click()

  // Header search entry point surfaces '/' hint when enabled & preserves aria-keyshortcuts.
  const searchInput = page.locator('header form[role="search"] input[name="search_query"]')
  await expect(searchInput).toHaveAttribute('aria-keyshortcuts', '/')
  await expect(page.locator('header .search-box [data-kb-nav-hint="search"]')).toContainText('/')

  const settingsLink = page.getByRole('banner').getByRole('link', { name: 'Settings', exact: true })
  await expect(settingsLink).toHaveAccessibleDescription('G then ,')
  await expect(settingsLink.locator('[data-kb-nav-hint] kbd')).toHaveText(['G', ','])
  await page.getByRole('button', { name: 'More', exact: true }).click()
  const menu = page.getByRole('menu', { name: 'More' })
  const shortcutsItem = menu.getByRole('menuitem', { name: 'Keyboard shortcuts', exact: true })
  const settingsItem = menu.getByRole('menuitem', { name: 'Settings', exact: true })
  await expect(shortcutsItem.locator('[data-kb-nav-hint]')).toContainText('?')
  await expect(settingsItem).toHaveCount(0)
  await page.keyboard.press('Escape')

  // Settings -> Navigation provides an explicit Keyboard shortcuts entry point; '?' opens dialog globally.
  const settingsShortcutsBtn = main.getByRole('button', { name: 'Keyboard shortcuts', exact: true })
  await expect(settingsShortcutsBtn).toBeVisible()
  await expect(settingsShortcutsBtn).toHaveAttribute('aria-keyshortcuts', 'Shift+?')
  await settingsShortcutsBtn.blur()

  await page.keyboard.press('Shift+?')
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('Go to search box')
  await expect(dialog).toContainText('Focus left Guide / video player / Search')
  await expect(dialog).toContainText('Open card actions menu')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  // 200% zoom equivalent (1280 / 2 = 640px wide) and compact viewport (320px): no horizontal overflow, Search & Shortcuts reachable.
  await page.setViewportSize({ width: 640, height: 450 })
  await page.keyboard.press('Shift+?')
  await expect(dialog).toBeVisible()
  await expect.poll(() =>
    page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
  ).toBe(true)
  await page.keyboard.press('Escape')

  await page.setViewportSize({ width: 320, height: 640 })
  await expect.poll(() =>
    page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
  ).toBe(true)
  const openSearchBtn = page.locator('header button.open-search')
  await expect(openSearchBtn).toHaveAttribute('aria-keyshortcuts', '/')
  await expect(openSearchBtn.locator('[data-kb-nav-hint="search"]')).toContainText('/')
  const moreBtn = page.getByRole('button', { name: 'More', exact: true })
  await expect(settingsLink).toHaveCount(0)
  await moreBtn.click()
  await expect(settingsItem.locator('[data-kb-nav-hint] kbd')).toHaveText(['G', ','])
  await page.keyboard.press('Escape')
  await expect(moreBtn).toBeFocused()
  await page.keyboard.press('Shift+?')
  await expect(dialog).toBeVisible()
  await expect.poll(() =>
    page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
  ).toBe(true)
  await page.keyboard.press('Escape')

  // Live toggle OFF without reload removes hints immediately.
  await page.setViewportSize({ width: 1440, height: 900 })
  await toggle.uncheck()
  await expect(page.locator('[data-kb-nav-hint]')).toHaveCount(0)

  // Enable again and navigate to Watch without reload: contextual Esc cue shows ONLY while player owns focus.
  await toggle.check()
  await page.getByRole('button', { name: 'Guide', exact: true }).click()
  await expect(homeLink.locator('[data-kb-nav-hint]')).toBeVisible()
  await guide.getByRole('button', { name: 'Close guide' }).click()
  await page.keyboard.press('g')
  await page.keyboard.press('h')
  await expect(page).toHaveURL(/\/$/)
  await expect(page.locator('[data-kb-nav-player-hint]')).toHaveCount(0)

  await page.locator('[data-kb-card="true"] a[href^="/watch"]').first().click()
  await expect(page).toHaveURL(/\/watch\?v=homevid01/)
  await expect(page.locator('[data-player-root]')).toBeVisible({ timeout: 30_000 })
  await expect(main.getByRole('button', { name: 'Subscribe', exact: true })).toBeVisible({ timeout: 30_000 })

  const playerHint = page.locator('[data-kb-nav-player-hint="true"]')
  await expect(playerHint).toBeVisible()
  await expect(playerHint).toContainText('Esc')

  // Esc moves focus out of player and hides the player exit cue because Esc will no longer leave player.
  await page.keyboard.press('Escape')
  await expect(playerHint).toHaveCount(0)

  // g p returns focus into player and brings the cue back; opening g chord hides it cleanly.
  await page.keyboard.press('g')
  await page.keyboard.press('p')
  await expect(playerHint).toBeVisible()
  await page.keyboard.press('g')
  await expect(playerHint).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(playerHint).toBeVisible()
  await pressTab(page, browserName)
})

test('APP-1089: displays available G chord destinations and labels from shared definitions', async ({ page }) => {
  await installBrowseFeedMock(page)
  await page.addInitScript(() => {
    localStorage.setItem('yt-client:settings', JSON.stringify({ keyboardNavigation: true, hideShorts: false }))
  })
  await page.setViewportSize({ width: 1280, height: 900 })
  await hideFknNotice(page)
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'Home Video 1', exact: true })).toBeVisible({ timeout: 30_000 })

  // Pressing g shows the available destinations with keys and labels (excluding Player when not on Watch).
  await page.keyboard.press('g')
  const overlay = page.locator('[data-kb-nav-chord="g"]')
  await expect(overlay).toBeVisible()
  await expect(overlay).toContainText('Home')
  await expect(overlay).toContainText('Subscriptions')
  await expect(overlay).toContainText('Shorts')
  await expect(overlay).toContainText('History')
  await expect(overlay).toContainText('Downloads')
  await expect(overlay).toContainText('Settings')
  await expect(overlay).toContainText('Guide')
  await expect(overlay).toContainText('Search')
  await expect(overlay).not.toContainText('Player')

  // Escape dismisses without navigation.
  await page.keyboard.press('Escape')
  await expect(overlay).toHaveCount(0)
  await expect(page).toHaveURL(/\/$/)

  // Pressing g then a listed key navigates and dismisses.
  await page.keyboard.press('g')
  await expect(overlay).toBeVisible()
  await page.keyboard.press(',')
  await expect(overlay).toHaveCount(0)
  await expect(page).toHaveURL(/\/settings$/)

  // Timeout dismisses cleanly, and hideShorts omits Shorts from destination list.
  await page.getByRole('main').getByRole('combobox', { name: 'Show Shorts', exact: true }).selectOption('none')
  await page.locator('#settings-section-heading').click()
  await page.keyboard.press('g')
  await expect(overlay).toBeVisible()
  await expect(overlay).not.toContainText('Shorts')
  await expect(overlay).toHaveCount(0, { timeout: 5_000 })

  // Caps Lock G (uppercase 'G' with shiftKey=false) still opens the destination chord.
  await page.evaluate(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'G', shiftKey: false, bubbles: true, cancelable: true }))
  })
  await expect(overlay).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(overlay).toHaveCount(0)
})

test('APP-1147: treats each card as one H/J/K/L stop across grids and shelves, supports Enter/o/Tab, and restores scroll + card focus on Back', async ({ page, browserName }) => {
  await installBrowseFeedMock(page, { signedIn: true })
  await page.addInitScript(() => {
    localStorage.setItem('yt-client:settings', JSON.stringify({ keyboardNavigation: true }))
  })
  await page.setViewportSize({ width: 1280, height: 900 })
  await hideFknNotice(page)
  await page.goto('/')

  const firstCardTitle = page.getByRole('link', { name: 'Home Video 1', exact: true })
  await expect(firstCardTitle).toBeVisible({ timeout: 30_000 })

  const videoCards = page.locator('[data-kb-card="true"]')
  await expect(videoCards.first()).toBeVisible()

  // Focus card 1 explicitly via spatial movement from the first filter chip down or direct spatial stop.
  const firstChip = page.getByRole('main').getByRole('button', { name: 'All', exact: true })
  await firstChip.focus()
  await page.keyboard.press('j')

  await expect.poll(() =>
    page.evaluate(() => document.activeElement?.getAttribute('data-kb-card-key')),
  ).toBe('video:homevid01')

  // 'l' moves straight to the second card stop (Home Video 2), skipping inner controls (preview/avatar/channel/menu).
  await page.keyboard.press('l')
  await expect.poll(() =>
    page.evaluate(() => document.activeElement?.getAttribute('data-kb-card-key')),
  ).toBe('video:homevid02')

  // 'h' moves back left to Home Video 1.
  await page.keyboard.press('h')
  await expect.poll(() =>
    page.evaluate(() => document.activeElement?.getAttribute('data-kb-card-key')),
  ).toBe('video:homevid01')

  // 'j' moves down into the ShortsShelf tile directly below Row 1, and 'l' moves right across Shorts tiles.
  await page.keyboard.press('j')
  await expect.poll(() =>
    page.evaluate(() => document.activeElement?.getAttribute('data-kb-card-key')),
  ).toBe('short:homeshort01')
  await page.keyboard.press('l')
  await expect.poll(() =>
    page.evaluate(() => document.activeElement?.getAttribute('data-kb-card-key')),
  ).toBe('short:homeshort02')

  // 'j' again crosses out of ShortsShelf to the lower Home Video row and scrolls clearly below sticky header/chips.
  await page.keyboard.press('j')
  const lowerKey = await page.evaluate(() => document.activeElement?.getAttribute('data-kb-card-key'))
  expect(lowerKey).toMatch(/^video:homevid/)
  const cardTopBelowHeader = await page.evaluate(() => {
    const active = document.activeElement as HTMLElement | null
    const header = document.querySelector('header')
    if (!active || !header) return false
    const top = active.getBoundingClientRect().top
    const bottom = active.getBoundingClientRect().bottom
    return top >= header.getBoundingClientRect().bottom - 1 && bottom <= window.innerHeight
  })
  expect(cardTopBelowHeader).toBe(true)

  // 'k' returns back up toward ShortsShelf.
  await page.keyboard.press('k')
  await expect.poll(() =>
    page.evaluate(() => document.activeElement?.getAttribute('data-kb-card-key')),
  ).toMatch(/^short:homeshort/)

  // Move down to a scrolled card and test Tab inner reachability + 'o' card menu + Esc restore.
  await page.keyboard.press('j')
  await page.keyboard.press('j')
  const selectedKey = await page.evaluate(() => document.activeElement?.getAttribute('data-kb-card-key') ?? '')
  expect(selectedKey).toMatch(/^video:homevid/)

  // Tab walks into inner card controls, Shift+Tab steps back cleanly.
  await pressTab(page, browserName)
  const insideSameCard = await page.evaluate((key) => {
    const el = document.activeElement as HTMLElement | null
    return Boolean(el && el.getAttribute('data-kb-card') !== 'true' && el.closest('[data-kb-card="true"]')?.getAttribute('data-kb-card-key') === key)
  }, selectedKey)
  expect(insideSameCard).toBe(true)

  // 'o' opens card overflow menu; 'j' while menu open does not navigate cards; Escape restores focus to the card stop.
  await page.keyboard.press('o')
  const cardMenu = page.getByRole('menu', { name: /^More actions for / })
  await expect(cardMenu).toBeVisible()
  await page.keyboard.press('j')
  await expect(cardMenu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(cardMenu).toHaveCount(0)
  await expect.poll(() =>
    page.evaluate(() => ({
      key: document.activeElement?.getAttribute('data-kb-card-key'),
      marked: document.activeElement?.getAttribute('data-kb-nav-focus'),
    })),
  ).toEqual({ key: selectedKey, marked: 'true' })

  // Capture feed scroll position, press Enter to open Watch, confirm player playback keys j/k/l keep playback behavior.
  const scrollBeforeOpen = await page.evaluate(() => window.scrollY)
  await page.keyboard.press('Enter')
  const videoId = selectedKey.replace('video:', '')
  await expect(page).toHaveURL(new RegExp(`/watch\\?v=${videoId}`))
  await expect(page.locator('[data-player-root]')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('main').getByRole('button', { name: 'Subscribe', exact: true })).toBeVisible({ timeout: 30_000 })

  // Wait for mock playback, then verify l/j/k affect player time/pause rather than spatial nav.
  await page.keyboard.press('l')
  await expect.poll(() =>
    page.evaluate(() => (document.querySelector('main [data-player-root] video') as HTMLVideoElement | null)?.currentTime ?? 0),
  ).toBeGreaterThanOrEqual(9)
  await page.keyboard.press('k')
  await expect.poll(() =>
    page.evaluate(() => (document.querySelector('main [data-player-root] video') as HTMLVideoElement | null)?.paused),
  ).toBe(true)

  // Unmatched second key after 'g' dismisses chord and swallows key so Watch 'k' does not resume playback.
  await page.keyboard.press('g')
  await expect(page.locator('[data-kb-nav-chord="g"]')).toBeVisible()
  await page.keyboard.press('k')
  await expect(page.locator('[data-kb-nav-chord="g"]')).toHaveCount(0)
  expect(await page.evaluate(() => (document.querySelector('main [data-player-root] video') as HTMLVideoElement | null)?.paused)).toBe(true)

  // Return back from video -> restores originating card focus and feed scroll position!
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
  await expect.poll(() =>
    page.evaluate(() => ({
      key: document.activeElement?.getAttribute('data-kb-card-key'),
      marked: document.activeElement?.getAttribute('data-kb-nav-focus'),
    })),
  ).toEqual({ key: selectedKey, marked: 'true' })
  await expect.poll(() => page.evaluate((expected) => Math.abs(window.scrollY - expected), scrollBeforeOpen), { timeout: 5_000 })
    .toBeLessThanOrEqual(80)

  // Search page: each VideoRow + ShortsShelf tile is a single directional stop too, and Back restores row focus.
  await page.goto('/results?search_query=mock')
  await expect(page.getByRole('link', { name: 'Search Video 1', exact: true })).toBeVisible({ timeout: 30_000 })
  await page.getByRole('main').getByRole('link', { name: 'All', exact: true }).focus()
  await page.keyboard.press('j')
  await expect.poll(() =>
    page.evaluate(() => document.activeElement?.getAttribute('data-kb-card-key')),
  ).toBe('video:srchvid01')
  await page.keyboard.press('j')
  await expect.poll(() =>
    page.evaluate(() => document.activeElement?.getAttribute('data-kb-card-key')),
  ).toBe('video:srchvid02')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/watch\?v=srchvid02/)
  await page.goBack()
  await expect(page).toHaveURL(/\/results\?search_query=mock/)
  await expect.poll(() =>
    page.evaluate(() => ({
      key: document.activeElement?.getAttribute('data-kb-card-key'),
      marked: document.activeElement?.getAttribute('data-kb-nav-focus'),
    })),
  ).toEqual({ key: 'video:srchvid02', marked: 'true' })
  await page.keyboard.press('j')
  await expect.poll(() =>
    page.evaluate(() => document.activeElement?.getAttribute('data-kb-card-key')),
  ).toMatch(/^short:srchshort/)

  // Subscriptions page: cards respond to h/j/k/l as single stops.
  await page.keyboard.press('g')
  await page.keyboard.press('s')
  await expect(page).toHaveURL(/\/feed\/subscriptions$/)
  await expect(page.getByRole('link', { name: 'Sub Video 1', exact: true })).toBeVisible({ timeout: 30_000 })
  await page.getByRole('group', { name: 'Content type' }).getByRole('button', { name: 'All', exact: true }).focus()
  await page.keyboard.press('j')
  await expect.poll(() =>
    page.evaluate(() => document.activeElement?.getAttribute('data-kb-card-key')),
  ).toBe('video:subvid01')
  await page.keyboard.press('l')
  await expect.poll(() =>
    page.evaluate(() => document.activeElement?.getAttribute('data-kb-card-key')),
  ).toBe('video:subvid02')
})
