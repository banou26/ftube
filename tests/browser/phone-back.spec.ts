import type { Locator, Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { setupShortsRoutes } from './mock-shorts'
import { installMockSocial } from './mock-social'
import { createRelayRoom } from './relay-room'
import { expect, hideFknNotice, test } from './test'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })
const menu = (page: Page, name: string) => page.getByRole('menu', { name, exact: true })
const video = (page: Page) => page.locator('[data-player-root] video')
const time = (page: Page) => video(page).evaluate((element: HTMLVideoElement) => element.currentTime)

/** How many presses of Back lead out of FTube, and how many of them only close something. */
const back = (page: Page) => page.evaluate(() => ({
  presses: navigation.currentEntry!.index,
  layers: (history.state as { layers?: number } | null)?.layers ?? 0,
}))

/** What is open now has its entry, `layers` in all. */
const settled = (page: Page, layers: number) => expect.poll(async () => (await back(page)).layers).toBe(layers)

/** Back as Android's swipe from the edge does it: the page sees a touch begin, which is then taken from it. */
const swipeBack = async (page: Page) => {
  const finger = await page.context().newCDPSession(page)
  await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 2, y: 400 }] })
  await finger.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
  // for a step back that the touch itself would lead to
  await page.waitForTimeout(300)
  await page.goBack()
}

/** Open a video from search, with two comments or two pages of comments. */
const openVideo = async (page: Page, more: Record<string, unknown> = {}, longThread = false) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installEngineHook(page, ({ more, longThread }) => ({
    call: async ({ method, args, next }) => {
      if (method === 'watch') return { ...await next(...args) as object, commentsHidden: false, commentCountText: longThread ? '24' : '2', ...more }
      if (method === 'liveChat') return args[1] ? new Promise(() => {}) : { items: [], cursor: 'next', view: 'TOP' }
      if (method === 'transcript') return { sections: [{ lines: [{ startMs: 0, timeText: '0:00', text: 'Hello' }] }] }
      if (method !== 'comments') return next(...args)
      const comment = (id: string, runs: object[]) => ({
        id, runs, text: '', publishedText: '1 hour ago', likeCountText: '12', replyCount: 0,
        isPinned: false, isHearted: false, isCreator: false, isLiked: false, isDisliked: false,
        author: { id: `UC${id}`, name: `@viewer${id}`, isVerified: false, isVerifiedArtist: false },
      })
      const numbered = (start: number, length: number) =>
        Array.from({ length }, (_, i) => comment(String(i + start), [{ text: `Comment number ${i + start}` }]))
      if (longThread && args[2]) return { disabled: false, items: numbered(13, 12) }
      return {
        disabled: false,
        cursor: longThread ? 'page2' : undefined,
        items: [
          comment('1', [{ text: 'As in ' }, { text: 'the other video', videoId: 'prevvid0002' }]),
          comment('2', [{ text: 'So good' }]),
          ...numbered(3, longThread ? 10 : 0),
        ],
      }
    },
  }), { more, longThread })
  await page.goto('/results?search_query=mock')
  await page.locator('main a[href^="/watch?v=dockvid0001"]').first().tap()
  await expect(page).toHaveURL(/\/watch\?v=dockvid0001/)
  await expect.poll(() => time(page), { timeout: 30_000 }).toBeGreaterThan(0.5)
  expect(await back(page)).toEqual({ presses: 1, layers: 0 })
}

const openGear = async (page: Page) => {
  const sheet = page.locator('[data-player-settings-sheet]')
  await expect(async () => {
    if (!await button(page, 'Settings').isVisible()) await page.locator('[data-player-root]').tap({ position: { x: 60, y: 60 } })
    await button(page, 'Settings').tap({ timeout: 1_000 })
    await expect(sheet).toBeVisible({ timeout: 1_000 })
  }).toPass()
  return sheet
}

test.describe('on a touch screen', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test('Back from either Friends tab returns to More, then to the page', async ({ page }) => {
    await hideFknNotice(page)
    await installMockSocial(page)
    await page.goto('/privacy')
    await button(page, 'More').tap()
    const more = menu(page, 'More')
    await settled(page, 1)
    for (const name of ['Friends', 'Watch together']) {
      await more.getByRole('menuitem', { name: 'Friends on FTube' }).tap()
      await page.getByRole('tab', { name, exact: true }).tap()
      await settled(page, 2)
      await swipeBack(page)
      await expect(more).toBeVisible()
      await settled(page, 1)
    }
    await more.getByRole('menuitem', { name: 'Friends on FTube' }).tap()
    await settled(page, 2)
    await page.evaluate(() => history.go(-2))
    await settled(page, 0)
    await expect(dialog(page, 'Friends and Watch together')).toHaveCount(0)
    await expect(more).toHaveCount(0)
    await expect(page).toHaveURL(/\/privacy$/)
  })

  test('Back closes the comments alone, and the video plays on where it is', async ({ page }) => {
    await openVideo(page)
    await button(page, 'Comments').tap()
    await expect(dialog(page, 'Comments')).toBeVisible()
    await settled(page, 1)

    // a card over the comments closes before them
    await button(page, 'View @viewer2 profile').tap()
    await expect(dialog(page, '@viewer2 profile')).toBeVisible()
    await settled(page, 2)
    await swipeBack(page)
    await expect(dialog(page, '@viewer2 profile')).toHaveCount(0)
    await expect(dialog(page, 'Comments')).toBeVisible()

    const before = await time(page)
    await page.goBack()
    await expect(dialog(page, 'Comments')).toHaveCount(0)
    await expect.poll(() => time(page)).toBeGreaterThan(before)
    expect(await time(page)).toBeLessThan(before + 10)
    await expect(page).toHaveURL(/\/watch\?v=dockvid0001/)
    await expect(page.getByRole('complementary', { name: 'Miniplayer', exact: true })).toHaveCount(0)
    expect(await back(page)).toEqual({ presses: 1, layers: 0 })
    await page.goBack()
    await expect(page).toHaveURL(/\/results/)
  })

  test('the comments stay in sight as a tablet turns, both ways', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 })
    await openVideo(page)
    await button(page, 'Comments').tap()
    const comment = page.getByText('So good')
    await expect(dialog(page, 'Comments').and(page.locator(':has-text("So good")'))).toBeVisible()
    await page.setViewportSize({ width: 1180, height: 820 })
    await expect(dialog(page, 'Comments')).toHaveCount(0)
    await expect(comment).toBeInViewport()
    await page.setViewportSize({ width: 820, height: 1180 })
    await expect(dialog(page, 'Comments').getByText('So good')).toBeVisible()
    await settled(page, 1)
  })

  test('a tablet keeps the comment being read when starting wide, until Back', async ({ page }) => {
    const wide = { width: 1180, height: 688 }
    const upright = { width: 820, height: 1048 }
    await page.setViewportSize(wide)
    await openVideo(page, {}, true)
    const row = (n: number) => page.getByText(`Comment number ${n}`, { exact: true })
    const center = (n: number) => row(n).evaluate(el => el.scrollIntoView({ block: 'center' }))
    const newest = page.getByRole('tab', { name: 'Newest' })
    await newest.tap()
    await center(10)
    await center(14)
    await expect(row(14)).toBeInViewport()
    const before = await time(page)
    await page.setViewportSize(upright)
    await expect(dialog(page, 'Comments')).toBeVisible()
    await expect(row(14)).toBeInViewport()
    await expect(newest).toHaveAttribute('aria-selected', 'true')
    await settled(page, 1)
    await center(20)
    await expect(row(20)).toBeInViewport()
    await page.setViewportSize(wide)
    await expect(dialog(page, 'Comments')).toHaveCount(0)
    await expect(row(20)).toBeInViewport()
    await settled(page, 0)
    await expect(newest).toHaveAttribute('aria-selected', 'true')
    await page.setViewportSize(upright)
    await expect(row(20)).toBeInViewport()
    await settled(page, 1)
    await page.goBack()
    await expect(dialog(page, 'Comments')).toHaveCount(0)
    await expect(page).toHaveURL(/\/watch\?v=dockvid0001/)
    await expect.poll(() => time(page)).toBeGreaterThan(before)
    expect(await back(page)).toEqual({ presses: 1, layers: 0 })
  })

  test('turning at the video or below the comments leaves the discussion closed', async ({ page }) => {
    const wide = { width: 1180, height: 688 }
    const upright = { width: 820, height: 1048 }
    await page.setViewportSize(wide)
    await openVideo(page, {}, true)
    const row = page.getByText('Comment number 12', { exact: true })
    await expect(row).toBeAttached()
    for (const at of ['video', 'suggestions']) {
      if (at === 'suggestions') {
        await row.evaluate(el => el.scrollIntoView({ block: 'center' }))
        await expect(row).toBeInViewport()
        const suggestions = page.locator('[data-comments-end-grid]')
        await suggestions.evaluate(el => el.scrollIntoView({ block: 'start' }))
        await expect(suggestions).toBeInViewport()
      }
      await page.setViewportSize(upright)
      await expect(button(page, 'Comments')).toHaveAttribute('aria-expanded', 'false')
      await expect(dialog(page, 'Comments')).toHaveCount(0)
      await settled(page, 0)
      await page.setViewportSize(wide)
      await expect(row).toBeAttached()
    }
  })

  test('a link in the comments leads on, and Back from there finds them closed', async ({ page }) => {
    await openVideo(page)
    await button(page, 'Comments').tap()
    await settled(page, 1)
    await dialog(page, 'Comments').getByRole('link', { name: 'the other video' }).tap()
    await expect(page).toHaveURL(/\/watch\?v=prevvid0002/)
    await expect(dialog(page, 'Comments')).toHaveCount(0)
    expect(await back(page)).toEqual({ presses: 2, layers: 0 })
    await page.goBack()
    await expect(page).toHaveURL(/\/watch\?v=dockvid0001/)
    await expect(button(page, 'Comments')).toBeVisible()
    await expect(dialog(page, 'Comments')).toHaveCount(0)
    expect(await back(page)).toEqual({ presses: 1, layers: 0 })
  })

  test('what is closed by hand leaves no step behind, not for Forward either', async ({ page }) => {
    await openVideo(page)
    for (const close of [
      () => button(page, 'Close comments').tap(),
      () => page.touchscreen.tap(195, 100),
    ]) {
      await button(page, 'Comments').tap()
      await settled(page, 1)
      await close()
      await expect(dialog(page, 'Comments')).toHaveCount(0)
      await expect.poll(() => back(page)).toEqual({ presses: 1, layers: 0 })
      await page.goForward()
      await expect.poll(() => back(page)).toEqual({ presses: 1, layers: 0 })
      await expect(dialog(page, 'Comments')).toHaveCount(0)
    }
    await expect(page).toHaveURL(/\/watch\?v=dockvid0001/)
  })

  test('Back closes also where history.state stays behind, as WebKit\'s can', async ({ page }) => {
    await openVideo(page)
    await button(page, 'Share').tap()
    await settled(page, 1)
    await page.evaluate(() => {
      const behind: unknown = history.state
      Object.defineProperty(history, 'state', { get: () => behind })
    })
    await page.goBack()
    await expect(dialog(page, 'Share')).toHaveCount(0)
    await expect(page).toHaveURL(/\/watch\?v=dockvid0001/)
  })

  test('Back goes from a page of the player\'s menu to the one before it', async ({ page }) => {
    await openVideo(page)
    const sheet = await openGear(page)
    await sheet.getByRole('menuitem', { name: /^Subtitles/ }).tap()
    await menu(page, 'Subtitles').getByRole('menuitem', { name: 'Options' }).tap()
    await menu(page, 'Options').getByRole('menuitem', { name: /^Font size/ }).tap()
    await settled(page, 4)
    for (const name of ['Options', 'Subtitles', 'Player settings']) {
      await page.goBack()
      await expect(menu(page, name)).toBeVisible()
    }
    // the page of a menu that opens in another one leads back to that one
    await sheet.getByRole('menuitem', { name: 'More options' }).tap()
    await sheet.getByRole('menuitem', { name: /^Repeat/ }).tap()
    await settled(page, 3)
    await page.goBack()
    await expect(menu(page, 'More options')).toBeVisible()
    await page.goBack()
    await expect(menu(page, 'Player settings')).toBeVisible()
    await page.goBack()
    await expect(sheet).toHaveCount(0)
    await expect(page).toHaveURL(/\/watch\?v=dockvid0001/)
    expect(await back(page)).toEqual({ presses: 1, layers: 0 })
  })

  test('Back leads from naming a profile to the editor of the player, and out of it', async ({ page }) => {
    await openVideo(page)
    await (await openGear(page)).getByRole('button', { name: 'Edit player layout' }).tap()
    const editor = dialog(page, 'Customize player')
    await editor.getByRole('button', { name: 'New profile' }).tap()
    await expect(editor.getByRole('textbox', { name: 'New profile' })).toBeVisible()
    await settled(page, 2)
    await page.goBack()
    await expect(editor.getByRole('textbox', { name: 'New profile' })).toHaveCount(0)
    await expect(editor).toBeVisible()
    await page.goBack()
    await expect(editor).toHaveCount(0)
    await expect(page).toHaveURL(/\/watch\?v=dockvid0001/)
  })

  test('of a window opened out of another one, Back closes that one alone', async ({ page }) => {
    await openVideo(page)
    await button(page, 'Share').tap()
    await dialog(page, 'Share').getByRole('button', { name: 'Embed', exact: true }).tap()
    await expect(dialog(page, 'Embed Video')).toBeVisible()
    await settled(page, 2)
    await page.goBack()
    await expect(dialog(page, 'Share')).toBeVisible()
    await page.goBack()
    await expect(dialog(page, 'Share')).toHaveCount(0)
    expect(await back(page)).toEqual({ presses: 1, layers: 0 })

    await button(page, 'More actions for Second Preview Video').first().tap()
    await page.getByRole('menuitem', { name: 'Save to playlist' }).tap()
    await dialog(page, 'Save to playlist').getByRole('button', { name: 'Create new playlist' }).tap()
    await expect(dialog(page, 'New playlist')).toBeVisible()
    await settled(page, 2)
    await page.goBack()
    await expect(dialog(page, 'Save to playlist')).toBeVisible()
    await dialog(page, 'Save to playlist').getByRole('button', { name: 'Close', exact: true }).tap()
    await expect.poll(() => back(page)).toEqual({ presses: 1, layers: 0 })

    await button(page, 'More actions').first().tap()
    await page.getByRole('menuitem', { name: 'Groups' }).tap()
    await dialog(page, 'Groups').getByRole('button', { name: 'New group' }).tap()
    await expect(dialog(page, 'New group')).toBeVisible()
    await settled(page, 2)
    await page.goBack()
    await expect(dialog(page, 'Groups')).toBeVisible()
  })

  test('a reload with something open starts with it closed', async ({ page }) => {
    await openVideo(page)
    await button(page, 'Share').tap()
    await settled(page, 1)
    await page.reload()
    await expect(button(page, 'Share')).toBeVisible({ timeout: 30_000 })
    await expect.poll(() => back(page)).toEqual({ presses: 1, layers: 0 })
    await expect(dialog(page, 'Share')).toHaveCount(0)
    await expect.poll(() => time(page), { timeout: 30_000 }).toBeGreaterThan(0.5)
    await page.goBack()
    await expect(page).toHaveURL(/\/results/)
  })

  test('Back closes the lists of a video, a party\'s chat and the reactions of a live one', async ({ page }) => {
    await createRelayRoom().seat(page, 'me')
    await openVideo(page, {
      isLive: true,
      chapters: [{ title: 'The start', startSeconds: 0 }, { title: 'The end', startSeconds: 90 }],
      transcriptPanel: { panelId: 'panel', params: 'params' },
    })
    const closes = async (what: Locator) => {
      await expect(what).toBeVisible()
      await settled(page, 1)
      await swipeBack(page)
      await expect(what).toHaveCount(0)
      await expect(page).toHaveURL(/\/watch\?v=dockvid0001/)
      expect(await back(page)).toEqual({ presses: 1, layers: 0 })
    }
    for (const list of ['chapters', 'transcript'] as const) {
      await page.locator('main').first().tap({ position: { x: 5, y: 5 } })
      await page.evaluate(async ([path, list]) => {
        const { setPanel } = await import(path) as typeof import('../../src/player/session')
        setPanel(list)
      }, ['/src/player/session.ts', list] as const)
      await closes(page.locator('.panel-slot'))
    }

    await button(page, 'Reactions').tap()
    await closes(page.getByRole('group', { name: 'Local reactions' }))

    await page.evaluate(async (path) => {
      const { party } = await import(path) as typeof import('../../src/party')
      await party.create()
    }, '/src/party/index.ts')
    await button(page, 'Party chat').tap()
    await closes(page.getByRole('region', { name: 'Party chat' }))
  })

  test('Back closes the side menu, and comes back from its links with it closed', async ({ page }) => {
    await openVideo(page)
    await button(page, 'Guide').tap()
    await expect(dialog(page, 'Guide')).toBeVisible()
    await settled(page, 1)
    await page.goBack()
    await expect(dialog(page, 'Guide')).toHaveCount(0)
    await expect(page).toHaveURL(/\/watch\?v=dockvid0001/)

    await button(page, 'Guide').tap()
    await settled(page, 1)
    await dialog(page, 'Guide').getByRole('link', { name: 'Downloads' }).tap()
    await expect(page).toHaveURL(/\/downloads$/)
    expect(await back(page)).toEqual({ presses: 2, layers: 0 })
    await page.goBack()
    await expect(page).toHaveURL(/\/watch\?v=dockvid0001/)
    await expect(dialog(page, 'Guide')).toHaveCount(0)
  })

  test('a link leads on also where the browser takes no step back', async ({ page }) => {
    await openVideo(page)
    await button(page, 'Guide').tap()
    await settled(page, 1)
    // as in a frame, where the step can be one of another frame
    await page.evaluate(() => { history.go = () => {} })
    await dialog(page, 'Guide').getByRole('link', { name: 'Downloads' }).tap()
    await expect(page).toHaveURL(/\/downloads$/)
    await expect(dialog(page, 'Guide')).toHaveCount(0)
  })

  test('a menu closes with Back page by page, and the page under it stays where it is', async ({ page }) => {
    await hideFknNotice(page)
    await page.goto('/settings?section=player')
    await expect(page.locator('main[data-settings-page="player"]')).toBeVisible({ timeout: 30_000 })
    await page.evaluate(() => scrollTo(0, 150))
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(150)
    await button(page, 'More').tap()
    await menu(page, 'More').getByRole('menuitem', { name: /^Appearance/ }).tap()
    await expect(menu(page, 'More').getByRole('menuitem', { name: 'Light theme' })).toBeVisible()
    await settled(page, 2)
    await swipeBack(page)
    await expect(menu(page, 'More').getByRole('menuitem', { name: 'Keyboard shortcuts' })).toBeVisible()
    await swipeBack(page)
    await expect(menu(page, 'More')).toHaveCount(0)
    await page.waitForTimeout(300)
    expect(await page.evaluate(() => scrollY)).toBe(150)
    // one window out of the menu takes the menu's step
    await button(page, 'More').tap()
    await menu(page, 'More').getByRole('menuitem', { name: 'Keyboard shortcuts' }).tap()
    await expect(dialog(page, 'Keyboard shortcuts')).toBeVisible()
    await settled(page, 1)
    await page.goBack()
    await expect(dialog(page, 'Keyboard shortcuts')).toHaveCount(0)
    await expect(page).toHaveURL(/\/settings\?section=player$/)
  })

  test('a finger that scrolls beside a menu closes it as it lifts, and leaves no step behind', async ({ page }) => {
    await hideFknNotice(page)
    await page.goto('/privacy')
    const start = await back(page)
    await button(page, 'More').tap()
    await settled(page, 1)
    const finger = await page.context().newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...points: { x: number, y: number }[]) =>
      finger.send('Input.dispatchTouchEvent', { type, touchPoints: points })
    await touch('touchStart', { x: 40, y: 700 })
    for (const y of [660, 600, 520, 440]) await touch('touchMove', { x: 40, y })
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(50)
    await expect(menu(page, 'More')).toBeVisible()
    await touch('touchEnd')
    await expect(menu(page, 'More')).toHaveCount(0)
    await expect.poll(() => back(page)).toEqual(start)
  })

  test('Back closes the search field, and leaves what was found in one step', async ({ page }) => {
    await hideFknNotice(page)
    await installMockPlayback(page)
    await page.goto('/privacy')
    const field = page.getByRole('combobox', { name: 'Search' })
    await button(page, 'Search FTube').tap()
    await expect(field).toBeFocused()
    await settled(page, 1)
    await page.goBack()
    await expect(field).toBeHidden()
    await expect(page).toHaveURL(/\/privacy$/)

    await button(page, 'Search FTube').tap()
    await page.keyboard.type('mock')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/results\?search_query=mock/)
    await expect(page.locator('main a[href^="/watch?v=dockvid0001"]').first()).toBeVisible()
    await expect.poll(() => back(page)).toEqual({ presses: 1, layers: 0 })
    // the field stands over what was found once it is written in again
    await field.tap()
    await settled(page, 1)
    await page.goBack()
    await expect(field).toBeHidden()
    await expect(page).toHaveURL(/\/results\?search_query=mock/)
    await page.goBack()
    await expect(page).toHaveURL(/\/privacy$/)

    // and does not come along to the page before
    await page.goForward()
    await expect(page).toHaveURL(/\/results\?search_query=mock/)
    await button(page, 'Search FTube').tap()
    await expect(field).toBeFocused()
    await field.blur()
    await settled(page, 0)
    await expect(field).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(/\/privacy$/)
    await expect(field).toBeHidden()
  })

  test('the filters of a search stay open from one to the next, and close before the results are left', async ({ page }) => {
    await hideFknNotice(page)
    await installMockPlayback(page)
    await page.goto('/privacy')
    await page.goto('/results?search_query=mock')
    await button(page, 'Filters').tap()
    const filters = dialog(page, 'Search filters')
    await filters.getByRole('button', { name: 'Custom range' }).tap()
    await expect(dialog(page, 'Custom upload dates')).toBeVisible()
    await settled(page, 2)
    await page.goBack()
    await expect(filters).toBeVisible()
    await filters.getByRole('link', { name: 'Channels' }).tap()
    await expect(page).toHaveURL(/type=/)
    await expect(filters).toBeVisible()
    await expect.poll(() => back(page)).toEqual({ presses: 3, layers: 1 })
    await page.goBack()
    await expect(filters).toHaveCount(0)
    await expect(page).toHaveURL(/type=/)
    await page.goBack()
    await expect(page).toHaveURL(/\/results\?search_query=mock$/)
  })

  test('Back ends the easter egg, and the page under it stays', async ({ page }) => {
    await hideFknNotice(page)
    await installMockPlayback(page)
    await page.goto('/privacy')
    await page.locator('main').tap({ position: { x: 5, y: 5 } })
    await page.evaluate(async (path) => {
      const { openEasterEggOverlay } = await import(path) as typeof import('../../src/easter-egg/header-bridge')
      openEasterEggOverlay()
    }, '/src/easter-egg/header-bridge.ts')
    await expect(page.locator('[data-easter-egg-overlay]')).toBeVisible({ timeout: 30_000 })
    await settled(page, 1)
    await page.goBack()
    await expect(page.locator('[data-easter-egg-overlay]')).toHaveCount(0)
    await expect(page).toHaveURL(/\/privacy$/)
  })

  test('Back leads through the pages of the sign-in card, and out of it', async ({ page }) => {
    await hideFknNotice(page)
    await page.route('**/card-page*', route => route.fulfill({
      contentType: 'text/html',
      body: route.request().url().endsWith('2') ? 'The second page' : '<a href="/card-page-2">Next</a>',
    }))
    await page.goto('/privacy')
    const card = dialog(page, 'Sign in to YouTube')
    const inner = page.frameLocator('iframe[title="Sign in to YouTube"]')
    const openSecondPage = async () => {
      await page.locator('main').tap({ position: { x: 5, y: 5 } })
      await page.evaluate(async (path) => {
        const { mountSignInModal } = await import(path) as typeof import('../../src/sign-in-modal')
        mountSignInModal().iframe.src = '/card-page'
      }, '/src/sign-in-modal.ts')
      await settled(page, 1)
      await inner.getByRole('link', { name: 'Next' }).tap()
      await expect(inner.getByText('The second page')).toBeVisible()
    }
    await openSecondPage()
    // goBack() waits for the page itself to move
    await page.evaluate(() => history.back())
    await expect(inner.getByRole('link', { name: 'Next' })).toBeVisible()
    await page.goBack()
    await expect(card).toHaveCount(0)
    await expect(page).toHaveURL(/\/privacy$/)

    await openSecondPage()
    await page.evaluate(() => { document.body.dataset.same = 'yes' })
    await card.getByRole('button', { name: 'Close', exact: true }).tap()
    await settled(page, 0)
    await expect(card).toHaveCount(0)
    await expect(page.locator('body')).toHaveAttribute('data-same', 'yes')
  })

  test('Back closes the comments and the description of a Short, and the next one keeps its address', async ({ page }) => {
    await setupShortsRoutes(page)
    await page.goto('/shorts/shortvid001')
    const active = page.locator('[data-short-id][data-active="true"]')
    await expect(active.locator('video')).toHaveJSProperty('paused', false)
    const first = await active.elementHandle()
    const start = await back(page)
    const comments = page.getByRole('complementary', { name: 'Comments' })
    await active.getByRole('button', { name: 'Comments', exact: true }).tap()
    await expect(comments).toBeVisible()
    await settled(page, 1)
    await page.goBack()
    await expect(comments).toHaveCount(0)

    await active.getByRole('button', { name: 'More actions', exact: true }).tap()
    await page.getByRole('menuitem', { name: /^Playback speed/ }).tap()
    await settled(page, 2)
    await page.goBack()
    await page.getByRole('menuitem', { name: 'Description' }).tap()
    await expect(dialog(page, 'Description')).toBeVisible()
    await settled(page, 1)
    await page.goBack()
    await expect(dialog(page, 'Description')).toHaveCount(0)
    await expect(page).toHaveURL(/\/shorts\/shortvid001$/)
    expect(await back(page)).toEqual(start)

    // a keyboard brings the next Short under the open comments
    await active.getByRole('button', { name: 'Comments', exact: true }).tap()
    await settled(page, 1)
    await page.keyboard.press('ArrowDown')
    await expect(page).toHaveURL(/\/shorts\/shortvid002$/)
    await expect.poll(() => back(page)).toEqual({ presses: start.presses + 1, layers: 1 })
    await page.goBack()
    await expect(comments).toHaveCount(0)
    await expect(page).toHaveURL(/\/shorts\/shortvid002$/)
    await expect(active).toHaveAttribute('data-short-id', 'shortvid002')
    expect(await back(page)).toEqual(start)
    expect(await first!.evaluate(slide => slide.isConnected)).toBe(true)
  })

  test('Back closes a panel of a chat, and the chat stays', async ({ page }) => {
    await hideFknNotice(page)
    const closes = async (chat: string, opener: string, panel: string, under = 0) => {
      const region = page.getByRole('region', { name: chat, exact: true })
      await region.getByRole('button', { name: opener, exact: true }).tap()
      await expect(dialog(page, panel)).toBeVisible()
      await settled(page, under + 1)
      await page.goBack()
      await expect(dialog(page, panel)).toHaveCount(0)
      await expect(region).toBeVisible()
      await settled(page, under)
    }
    await page.goto('/privacy')
    await page.evaluate(async (path) => {
      const { mountLiveChatHarness } = await import(path) as typeof import('./fixtures/live-chat-harness')
      mountLiveChatHarness()
    }, '/tests/browser/fixtures/live-chat-harness.tsx')
    await closes('Live chat', 'Top fans', 'Top fans')
    await closes('Live chat', 'Customize over-screen messages', 'Over-screen chat messages')

    await page.goto('/privacy')
    await page.evaluate(async (path) => {
      const { mountPartyOverScreenHarness } = await import(path) as typeof import('./fixtures/party-over-screen-harness')
      await mountPartyOverScreenHarness()
    }, '/tests/browser/fixtures/party-over-screen-harness.tsx')
    await button(page, 'Party chat').tap()
    // the chat itself is closed by Back too
    await closes('Party chat', 'Chat settings', 'Chat settings', 1)
  })

  test('what opens by itself after Back gets its step at the next touch', async ({ page }) => {
    await openVideo(page)
    await button(page, 'Share').tap()
    await settled(page, 1)
    await page.goBack()
    await expect(dialog(page, 'Share')).toHaveCount(0)
    await page.evaluate(async (path) => {
      const { openDownloadDialog } = await import(path) as typeof import('../../src/downloads/store')
      openDownloadDialog({ videoId: 'dockvid0001', title: 'First Search Video' })
    }, '/src/downloads/store.ts')
    await expect(dialog(page, 'Download')).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(300)
    expect(await back(page)).toEqual({ presses: 1, layers: 0 })
    await dialog(page, 'Download').getByRole('heading', { name: 'Download' }).tap()
    await settled(page, 1)
    await page.goBack()
    await expect(dialog(page, 'Download')).toHaveCount(0)
  })
})

test.describe('with a mouse', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false })

  test('Back leaves the page', async ({ page }) => {
    await hideFknNotice(page)
    await installMockPlayback(page)
    await page.goto('/results?search_query=mock')
    await page.locator('main a[href^="/watch?v=dockvid0001"]').first().click()
    await button(page, 'Share').click()
    await expect(dialog(page, 'Share')).toBeVisible()
    await page.waitForTimeout(300)
    expect(await back(page)).toEqual({ presses: 1, layers: 0 })
    await page.goBack()
    await expect(page).toHaveURL(/\/results/)
  })
})
