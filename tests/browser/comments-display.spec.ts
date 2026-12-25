import { installFakeBar } from './fkn-bar-helper'
import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/comments-harness.tsx'

test('renders creator hearts, vertical reply thread connectors, creator pills, and emoji picker in both composers', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/privacy')
  await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 90_000 })

  const root = page.locator('[data-comments-harness="true"]')
  await expect(async () => {
    await page.evaluate(async (path) => {
      const harness = await import(path) as { mountCommentsHarness: () => { postedComments: () => string[], postedReplies: () => { actionsToken: string, text: string }[] } }
      const state = harness.mountCommentsHarness()
      ;(window as unknown as { __commentsHarness?: typeof state }).__commentsHarness = state
    }, HARNESS)
    await expect(root.locator('.comment')).toHaveCount(2, { timeout: 15_000 })
  }).toPass({ timeout: 120_000 })

  const firstComment = root.locator('.comment').nth(0)
  await expect(firstComment.locator('[data-pinned-comment="true"]')).toHaveCount(0)
  const firstHeart = firstComment.locator('.actions [data-creator-heart="true"]')
  await expect(firstHeart).toHaveAttribute('aria-label', 'Loved by Creator')
  await expect(firstHeart).toHaveAttribute('title', 'Loved by Creator')
  await expect(firstHeart.locator('img.heart-avatar')).toHaveJSProperty('complete', true)
  const heartImgWidth = await firstHeart.locator('img.heart-avatar').evaluate((img: HTMLImageElement) => img.naturalWidth)
  expect(heartImgWidth).toBeGreaterThan(0)
  await expect(firstComment.locator('.byline').first().getByRole('img', { name: 'Member (6 months)' })).toBeVisible()

  const secondComment = root.locator('.comment').nth(1)
  const pinnedBadge = secondComment.locator('[data-pinned-comment="true"]')
  await expect(pinnedBadge).toBeVisible()
  await expect(pinnedBadge).toHaveText('Pinned by @Creator')
  await expect(pinnedBadge.locator('svg')).toBeVisible()
  const pinnedBelowByline = await secondComment.evaluate((el) => {
    const pin = el.querySelector('[data-pinned-comment="true"]')!.getBoundingClientRect()
    const byline = el.querySelector('.byline')!.getBoundingClientRect()
    return pin.bottom <= byline.top + 1
  })
  expect(pinnedBelowByline).toBe(true)
  await expect(secondComment.locator('.author.creator')).toBeVisible()
  const fallbackHeart = secondComment.locator('.actions [data-creator-heart="true"]')
  await expect(fallbackHeart).toHaveAttribute('aria-label', 'Loved by creator')
  await expect(fallbackHeart.locator('img')).toHaveCount(0)
  await expect(fallbackHeart.locator('svg')).toBeVisible()

  const repliesToggle = firstComment.getByRole('button', { name: 'Comments, 2 replies', exact: true })
  await repliesToggle.click()
  const replyRows = firstComment.locator('.reply-list .reply-row')
  await expect(replyRows).toHaveCount(2)
  await expect(replyRows.nth(0).locator('[data-creator-heart="true"]')).toBeVisible()
  await expect(replyRows.nth(1).locator('[data-creator-heart="true"]')).toHaveCount(0)
  await expect(replyRows.nth(1).locator('.name.creator')).toBeVisible()
  await expect(replyRows.nth(0).getByRole('img', { name: 'Member (1 month)' })).toBeVisible()

  const connectorMetrics = await replyRows.evaluateAll((rows) =>
    rows.map((row) => {
      const before = getComputedStyle(row, '::before')
      const after = getComputedStyle(row, '::after')
      return {
        beforeLeft: Number.parseFloat(before.borderLeftWidth),
        beforeBottom: Number.parseFloat(before.borderBottomWidth),
        beforeColor: before.borderLeftColor,
        beforeContent: before.content,
        afterLeft: Number.parseFloat(after.borderLeftWidth),
        afterContent: after.content,
      }
    }),
  )
  expect(connectorMetrics[0]!.beforeContent).not.toBe('none')
  expect(connectorMetrics[0]!.beforeLeft).toBeGreaterThan(0)
  expect(connectorMetrics[0]!.beforeBottom).toBeGreaterThan(0)
  expect(connectorMetrics[0]!.afterContent).not.toBe('none')
  expect(connectorMetrics[0]!.afterLeft).toBeGreaterThan(0)
  expect(connectorMetrics[1]!.beforeContent).not.toBe('none')
  expect(connectorMetrics[1]!.beforeLeft).toBeGreaterThan(0)
  expect(connectorMetrics[1]!.afterContent).toBe('none')

  const threadLine = firstComment.locator('.reply-rows button.thread-line')
  await expect(threadLine).toBeVisible()
  await expect(threadLine).toHaveAttribute('aria-label', 'Collapse replies')
  const railGeometry = await firstComment.evaluate(() => {
    const rail = document.querySelector('.reply-rows button.thread-line')!.getBoundingClientRect()
    const avatar = document.querySelector('.reply-rows .reply-row .avatar')!.getBoundingClientRect()
    return { railRight: rail.right, railHeight: rail.height, avatarLeft: avatar.left }
  })
  expect(railGeometry.railHeight).toBeGreaterThan(40)
  expect(railGeometry.railRight).toBeLessThanOrEqual(railGeometry.avatarLeft + 0.5)

  await threadLine.hover()
  await expect.poll(() =>
    replyRows.nth(0).evaluate((row) => getComputedStyle(row, '::before').borderLeftColor),
  ).not.toBe(connectorMetrics[0]!.beforeColor)

  await threadLine.click()
  await expect(replyRows).toHaveCount(0)
  await expect(repliesToggle).toHaveAttribute('aria-expanded', 'false')
  await expect(repliesToggle).toBeFocused()
  await repliesToggle.click()
  await expect(replyRows).toHaveCount(2)

  const topComposer = root.locator('.composer.top')
  const topInput = topComposer.getByRole('textbox', { name: 'Add a comment', exact: true })
  await topInput.fill('Hi there')
  await topInput.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 2))
  await topComposer.getByRole('button', { name: 'Insert emoji', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'Emoji picker', exact: true })
  await expect(picker).toBeVisible()
  await picker.getByRole('searchbox', { name: 'Search emoji', exact: true }).fill('fire')
  await picker.getByRole('button', { name: 'Fire', exact: true }).click()
  await expect(topInput).toHaveValue('Hi🔥 there')
  await page.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)
  await topComposer.getByRole('button', { name: 'Comment', exact: true }).click()
  await expect(topInput).toHaveValue('')

  await firstComment.locator(':scope > .body > .comment-lead > .actions').getByRole('button', { name: 'Reply', exact: true }).click()
  const replyComposer = firstComment.locator('.composer')
  const replyInput = replyComposer.getByRole('textbox', { name: 'Add a reply', exact: true })
  await replyInput.fill('Great')
  await replyComposer.getByRole('button', { name: 'Insert emoji', exact: true }).click()
  await expect(picker).toBeVisible()
  await expect(picker.getByRole('searchbox', { name: 'Search emoji', exact: true })).toBeFocused()
  const smileysTab = picker.getByRole('tab', { name: 'Smileys', exact: true })
  await smileysTab.focus()
  await page.keyboard.press('ArrowRight')
  await expect(picker.getByRole('tab', { name: 'Gestures', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(picker.getByRole('tab', { name: 'Gestures', exact: true })).toBeFocused()
  await picker.getByRole('button', { name: 'Clapping hands', exact: true }).click()
  await expect(replyInput).toHaveValue('Great👏')
  await page.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)
  await replyComposer.getByRole('button', { name: 'Reply', exact: true }).click()
  await expect(replyComposer).toHaveCount(0)

  const posted = await page.evaluate(() => {
    const state = (window as unknown as { __commentsHarness: { postedComments: () => string[], postedReplies: () => { actionsToken: string, text: string }[] } }).__commentsHarness
    return { comments: state.postedComments(), replies: state.postedReplies() }
  })
  expect(posted.comments).toEqual(['Hi🔥 there'])
  expect(posted.replies).toEqual([{ actionsToken: 'tok-1', text: 'Great👏' }])
})

test('signed out, Follow on a commenter\'s card waits for the name of the channel', async ({ page }) => {
  await page.goto('/privacy')
  const root = page.locator('[data-comments-harness="true"]')
  await expect(async () => {
    if (await root.count() === 0) {
      await page.evaluate(async (path) => {
        const harness = await import(path) as typeof import('./fixtures/comments-harness')
        const holdProfile = new Promise<void>((resolve) => { Object.assign(window, { answerProfile: resolve }) })
        harness.mountCommentsHarness({ signedOut: true, holdProfile })
      }, HARNESS)
    }
    await expect(root.locator('.comment')).toHaveCount(2, { timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  await root.getByRole('button', { name: 'View @fan profile', exact: true }).click()
  const card = page.locator('[data-comment-profile-card="UC1"]')
  const follow = card.getByRole('button', { name: 'Follow', exact: true })
  await expect(follow).toBeDisabled()
  await page.evaluate(() => (window as unknown as { answerProfile: () => void }).answerProfile())
  await expect(follow).toBeEnabled()
  await expect(card).toContainText('Fan Commenter')
})

test('opens mini profile card when clicking top-level or reply commenter avatar', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')

  const root = page.locator('[data-comments-harness="true"]')
  await expect(async () => {
    if (await root.count() === 0) {
      await page.evaluate(async (path) => {
        const harness = await import(path) as typeof import('./fixtures/comments-harness')
        harness.mountCommentsHarness()
      }, HARNESS)
    }
    await expect(root.locator('.comment')).toHaveCount(2, { timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  const firstComment = root.locator('.comment').nth(0)
  await firstComment.getByRole('button', { name: 'View @fan profile', exact: true }).click()
  const card = page.locator('[data-comment-profile-card="UC1"]')
  await expect(card).toBeVisible()
  expect(page.url()).toContain('/privacy')
  await expect(card).toContainText('Fan Commenter')
  await expect(card).toContainText('@fan')
  await expect(card).toContainText('Joined Mar 15, 2016')
  await expect(card).toContainText('52 subscribers')
  await expect(card.getByRole('link', { name: 'View channel', exact: true })).toHaveAttribute('href', '/channel/UC1')

  const subBtn = card.getByRole('button', { name: 'Subscribe', exact: true })
  await subBtn.click()
  await expect(card.getByRole('button', { name: 'Subscribed', exact: true })).toBeVisible()

  await page.setViewportSize({ width: 1280, height: 360 })
  await expect.poll(async () => card.evaluate((el) => ({
    height: el.getBoundingClientRect().height,
    overflowY: getComputedStyle(el).overflowY,
  }))).toEqual(expect.objectContaining({ overflowY: 'auto' }))
  expect((await card.boundingBox())!.height).toBeLessThanOrEqual(360 - 14)
  await page.setViewportSize({ width: 1280, height: 800 })

  await page.keyboard.press('Escape')
  await expect(card).toHaveCount(0)

  const repliesToggle = firstComment.getByRole('button', { name: 'Comments, 2 replies', exact: true })
  await repliesToggle.click()
  await firstComment.getByRole('button', { name: 'View @reply1 profile', exact: true }).click()
  const replyCard = page.locator('[data-comment-profile-card="UC2"]')
  await expect(replyCard).toBeVisible()
  await expect(replyCard).toContainText('Reply Author')

  // Collapsing the reply thread removes the anchor and must close the floating card cleanly.
  await firstComment.locator('.reply-rows button.thread-line').click()
  await expect(replyCard).toHaveCount(0)

  await repliesToggle.click()
  await firstComment.getByRole('button', { name: 'View @reply1 profile', exact: true }).click()
  await expect(replyCard).toBeVisible()
  await root.locator('h2').click()
  await expect(replyCard).toHaveCount(0)
})

test('renders nested comment replies with curved connectors, per-reply actions, and multi-level expansion', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')

  const root = page.locator('[data-comments-harness="true"]')
  await expect(async () => {
    if (await root.count() === 0) {
      await page.evaluate(async (path) => {
        const harness = await import(path) as typeof import('./fixtures/comments-harness')
        const state = harness.mountCommentsHarness({ nested: true })
        ;(window as unknown as { __commentsHarness?: typeof state }).__commentsHarness = state
      }, HARNESS)
    }
    await expect(root.locator('.comment')).toHaveCount(2, { timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  const readParentStem = async (row: import('@playwright/test').Locator) =>
    row.evaluate((el) => {
      const target = el.querySelector(':scope > .body > .comment-lead') ?? el
      const before = getComputedStyle(target, '::before')
      return {
        content: before.content,
        height: Number.parseFloat(before.height) || 0,
        borderLeftWidth: Number.parseFloat(before.borderLeftWidth),
        borderBottomWidth: Number.parseFloat(before.borderBottomWidth),
        borderBottomLeftRadius: Number.parseFloat(before.borderBottomLeftRadius),
      }
    })

  const firstComment = root.locator('.comment').nth(0)
  await expect(firstComment).toHaveClass(/has-replies/)
  const collapsedStem = await readParentStem(firstComment)
  expect(collapsedStem.content).not.toBe('none')
  expect(collapsedStem.height).toBeGreaterThan(0)
  expect(collapsedStem.borderLeftWidth).toBeGreaterThan(0)
  expect(collapsedStem.borderBottomWidth).toBeGreaterThan(0)
  expect(collapsedStem.borderBottomLeftRadius).toBeGreaterThan(0)

  await firstComment.getByRole('button', { name: 'Comments, 3 replies', exact: true }).click()

  const lvl1Row = firstComment.locator(':scope > .body > .replies-block > .reply-list > .reply-rows > .reply-row').nth(0)
  await expect(lvl1Row).toBeVisible()
  await expect(lvl1Row).toContainText('Level 1 reply')
  await expect(lvl1Row).toHaveClass(/has-replies/)

  const expandedStem = await readParentStem(firstComment)
  expect(expandedStem.content).not.toBe('none')
  expect(expandedStem.height).toBeGreaterThan(0)
  expect(expandedStem.borderLeftWidth).toBeGreaterThan(0)
  expect(expandedStem.borderBottomWidth).toBe(0)
  expect(expandedStem.borderBottomLeftRadius).toBe(0)

  const lvl1Stem = await readParentStem(lvl1Row)
  expect(lvl1Stem.content).not.toBe('none')
  expect(lvl1Stem.height).toBeGreaterThan(0)
  expect(lvl1Stem.borderLeftWidth).toBeGreaterThan(0)
  expect(lvl1Stem.borderBottomWidth).toBe(0)
  await expect(lvl1Row.locator(':scope > .body > .comment-lead > .actions').getByRole('button', { name: 'Like', exact: true })).toBeVisible()
  await expect(lvl1Row.locator(':scope > .body > .comment-lead > .actions').getByRole('button', { name: 'Dislike', exact: true })).toBeVisible()
  await expect(lvl1Row.locator(':scope > .body > .comment-lead > .actions').getByRole('button', { name: 'Reply', exact: true })).toBeVisible()

  const lvl2List = lvl1Row.locator(':scope > .body > .replies-block > .reply-list')
  const lvl2Row = lvl2List.locator(':scope > .reply-rows > .reply-row').nth(0)
  await expect(lvl2Row).toContainText('Level 2 inline reply')
  await expect(lvl2Row).toHaveClass(/has-replies/)
  const lvl2CollapsedStem = await readParentStem(lvl2Row)
  expect(lvl2CollapsedStem.content).not.toBe('none')
  expect(lvl2CollapsedStem.borderLeftWidth).toBeGreaterThan(0)
  expect(lvl2CollapsedStem.borderBottomWidth).toBeGreaterThan(0)
  await expect(lvl2List.locator(':scope > .reply-rows > button.thread-line')).toBeVisible()
  const lvl2Curve = await lvl2Row.evaluate((el) => {
    const before = getComputedStyle(el, '::before')
    return {
      borderLeftWidth: Number.parseFloat(before.borderLeftWidth),
      borderBottomWidth: Number.parseFloat(before.borderBottomWidth),
      borderBottomLeftRadius: Number.parseFloat(before.borderBottomLeftRadius),
    }
  })
  expect(lvl2Curve.borderLeftWidth).toBeGreaterThan(0)
  expect(lvl2Curve.borderBottomWidth).toBeGreaterThan(0)
  expect(lvl2Curve.borderBottomLeftRadius).toBeGreaterThan(0)

  await lvl2Row.getByRole('button', { name: 'Comments, 1 reply', exact: true }).click()
  const lvl3Row = lvl2Row.locator(':scope > .body > .replies-block > .reply-list > .reply-rows > .reply-row').nth(0)
  await expect(lvl3Row).toContainText('Level 3 nested reply')

  // Expanding nested level 3 preserves both the nested parent stem and the top-level parent stem.
  expect((await readParentStem(lvl2Row)).content).not.toBe('none')
  expect((await readParentStem(firstComment)).content).not.toBe('none')

  await lvl2Row.locator(':scope > .body > .comment-lead > .actions').getByRole('button', { name: 'Reply', exact: true }).click()
  const deepComposer = lvl2Row.locator(':scope > .body > .comment-lead > .composer')
  await deepComposer.getByRole('textbox', { name: 'Add a reply', exact: true }).fill('Deep reply')
  await deepComposer.getByRole('button', { name: 'Reply', exact: true }).click()
  await expect(deepComposer).toHaveCount(0)

  const posted = await page.evaluate(() => {
    const state = (window as unknown as { __commentsHarness: { postedReplies: () => { actionsToken: string, text: string }[] } }).__commentsHarness
    return state.postedReplies()
  })
  expect(posted).toEqual([{ actionsToken: 'tok-r1-1', text: 'Deep reply' }])

  const lvl2ThreadLine = lvl2List.locator(':scope > .reply-rows > button.thread-line')
  await lvl2ThreadLine.click()
  await expect(lvl2Row).toHaveCount(0)
  await expect(lvl1Row).toBeVisible()
  const lvl2Reopen = lvl1Row.locator(':scope > .body > .comment-lead .actions button.branch-count')
  await expect(lvl2Reopen).toHaveAttribute('aria-expanded', 'false')
  await expect(lvl2Reopen).toBeFocused()
  await lvl2Reopen.click()
  await expect(lvl2Row).toBeVisible()
})

test('reveals comment composer actions and animated underline on focus, and inserts channel emojis', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')

  const root = page.locator('[data-comments-harness="true"]')
  await expect(async () => {
    if (await root.count() === 0) {
      await page.evaluate(async (path) => {
        const harness = await import(path) as typeof import('./fixtures/comments-harness')
        const state = harness.mountCommentsHarness()
        ;(window as unknown as { __commentsHarness?: typeof state }).__commentsHarness = state
      }, HARNESS)
    }
    await expect(root.locator('.comment')).toHaveCount(2, { timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  const topComposer = root.locator('.composer.top')
  const avatarImg = topComposer.locator('.composer-avatar img')
  await expect(avatarImg).toBeVisible()
  await expect(avatarImg).toHaveJSProperty('complete', true)
  expect(await avatarImg.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0)

  await expect(topComposer.locator('.composer-actions')).toHaveCount(0)
  await expect(topComposer.getByRole('button', { name: 'Comment', exact: true })).toHaveCount(0)
  const initialAvatarWidth = await topComposer.locator('.composer-avatar').evaluate(
    el => el.getBoundingClientRect().width,
  )
  const initialScale = await topComposer.locator('.composer-field').evaluate(
    el => getComputedStyle(el, '::after').transform,
  )
  expect(initialScale).toBe('matrix(0, 0, 0, 1, 0, 0)')

  const topInput = topComposer.getByRole('textbox', { name: 'Add a comment', exact: true })
  await topInput.click()
  await expect(topComposer).toHaveClass(/active/)
  await expect(topComposer.locator('.composer-actions')).toBeVisible()
  await expect(topComposer.getByRole('button', { name: 'Cancel', exact: true })).toBeEnabled()
  await expect(topComposer.getByRole('button', { name: 'Comment', exact: true })).toBeDisabled()

  await expect.poll(async () =>
    topComposer.locator('.composer-field').evaluate(el => getComputedStyle(el, '::after').transform),
  ).toBe('matrix(1, 0, 0, 1, 0, 0)')
  await expect.poll(async () =>
    topComposer.locator('.composer-avatar').evaluate(el => el.getBoundingClientRect().width),
  ).toBeGreaterThan(initialAvatarWidth)

  await topComposer.getByRole('button', { name: 'Insert emoji', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'Emoji picker', exact: true })
  await expect(picker).toBeVisible()
  await expect(picker.getByRole('tab', { name: 'Channel', exact: true })).toBeVisible()
  await picker.getByRole('button', { name: ':fanwave:', exact: true }).click()
  await expect(topInput).toHaveValue(':fanwave: ')
  await page.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)

  await topComposer.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(topInput).toHaveValue('')
  await expect(topComposer).not.toHaveClass(/active/)
  await expect(topComposer.locator('.composer-actions')).toHaveCount(0)
})

test('keeps comment profile card clear of FKN\'s Docked bar in tall and short viewports', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await installFakeBar(page, 'docked')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/privacy', { waitUntil: 'domcontentloaded' })
  await expect(page.locator('main')).toBeVisible()

  const root = page.locator('[data-comments-harness="true"]')
  await expect(async () => {
    if (await root.count() === 0) {
      await page.evaluate(async (path) => {
        const harness = await import(path) as typeof import('./fixtures/comments-harness')
        harness.mountCommentsHarness()
      }, HARNESS)
    }
    await expect(root.locator('.comment')).toHaveCount(2, { timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  const avatar = root.locator('.comment').nth(0).getByRole('button', { name: 'View @fan profile', exact: true })
  await avatar.click()

  const card = page.locator('[data-comment-profile-card="UC1"]')
  await expect(card).toBeVisible()
  await avatar.evaluate((el) => {
    document.body.style.paddingBottom = '800px'
    const top = el.getBoundingClientRect().top + window.scrollY
    window.scrollTo(0, Math.max(0, top - 20))
  })
  await expect.poll(async () => (await card.boundingBox())?.y ?? 0).toBeGreaterThanOrEqual(48)

  await page.setViewportSize({ width: 1280, height: 240 })
  await expect.poll(async () => {
    const box = await card.boundingBox()
    return box ? { top: box.y >= 48, bottom: box.y + box.height <= 240 - 8 } : null
  }).toEqual({ top: true, bottom: true })
  const shortBox = (await card.boundingBox())!
  expect(shortBox.y).toBeGreaterThanOrEqual(48)
  expect(shortBox.y + shortBox.height).toBeLessThanOrEqual(240 - 8)
})

test('aligns multi-level thread trunks with parent avatars, hides open toggle, and connects Show more replies (APP-1260)', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')

  const root = page.locator('[data-comments-harness="true"]')
  await expect(async () => {
    if (await root.count() === 0) {
      await page.evaluate(async (path) => {
        const harness = await import(path) as typeof import('./fixtures/comments-harness')
        harness.mountCommentsHarness({ nested: true, moreReplies: true })
      }, HARNESS)
    }
    await expect(root.locator('.comment')).toHaveCount(2, { timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  const firstComment = root.locator('.comment').nth(0)
  await firstComment.getByRole('button', { name: 'Comments, 3 replies', exact: true }).click()

  const lvl1Row = firstComment.locator(':scope > .body > .replies-block > .reply-list > .reply-rows > .reply-row').nth(0)
  await expect(lvl1Row).toBeVisible()
  const lvl2Row = lvl1Row.locator(':scope > .body > .replies-block > .reply-list > .reply-rows > .reply-row').nth(0)
  await lvl2Row.getByRole('button', { name: 'Comments, 1 reply', exact: true }).click()
  const lvl3Row = lvl2Row.locator(':scope > .body > .replies-block > .reply-list > .reply-rows > .reply-row').nth(0)
  await expect(lvl3Row).toBeVisible()

  await expect(firstComment.locator(':scope > .body > .replies-block > button.replies')).toHaveCount(0)
  await expect(lvl2Row.locator(':scope > .body > .replies-block > button.replies')).toHaveCount(0)
  await expect(firstComment.locator(':scope > .body > .comment-lead .branch-count')).toHaveAttribute('aria-expanded', 'true')
  await expect(lvl2Row.locator(':scope > .body > .comment-lead .branch-count')).toHaveAttribute('aria-expanded', 'true')

  const geometry = await firstComment.evaluate((topEl) => {
    const strokeX = (el: Element, pseudo: '::before' | '::after') => {
      const rect = el.getBoundingClientRect()
      const style = getComputedStyle(el, pseudo)
      return rect.left + Number.parseFloat(style.left) + Number.parseFloat(style.borderLeftWidth) / 2
    }
    const avatarCenterX = (el: Element) => {
      const r = el.querySelector(':scope > .avatar')!.getBoundingClientRect()
      return r.left + r.width / 2
    }
    const stemStyle = (el: Element) => {
      const lead = el.querySelector(':scope > .body > .comment-lead')!
      const s = getComputedStyle(lead, '::before')
      const leadRect = lead.getBoundingClientRect()
      return {
        borderLeftWidth: Number.parseFloat(s.borderLeftWidth),
        borderBottomWidth: Number.parseFloat(s.borderBottomWidth),
        borderBottomLeftRadius: Number.parseFloat(s.borderBottomLeftRadius),
        strokeX: strokeX(lead, '::before'),
        bottomY: leadRect.top + Number.parseFloat(s.top) + Number.parseFloat(s.height),
      }
    }

    const r1 = topEl.querySelector(':scope > .body > .replies-block > .reply-list > .reply-rows > .reply-row')!
    const r2 = r1.querySelector(':scope > .body > .replies-block > .reply-list > .reply-rows > .reply-row')!
    const r3 = r2.querySelector(':scope > .body > .replies-block > .reply-list > .reply-rows > .reply-row')!
    const more = topEl.querySelector(':scope > .body > .replies-block > .reply-list > .reply-rows > .reply-more')
    const moreBefore = more ? getComputedStyle(more, '::before') : undefined
    const r1After = getComputedStyle(r1, '::after')

    return {
      topAvatarCenterX: avatarCenterX(topEl),
      topBodyLeft: topEl.querySelector(':scope > .body')!.getBoundingClientRect().left,
      topStem: stemStyle(topEl),
      lvl1AvatarLeft: r1.querySelector(':scope > .avatar')!.getBoundingClientRect().left,
      lvl1RowTop: r1.getBoundingClientRect().top,
      lvl1ElbowX: strokeX(r1, '::before'),
      lvl1AvatarCenterX: avatarCenterX(r1),
      lvl1BodyLeft: r1.querySelector(':scope > .body')!.getBoundingClientRect().left,
      lvl1Stem: stemStyle(r1),
      lvl2AvatarLeft: r2.querySelector(':scope > .avatar')!.getBoundingClientRect().left,
      lvl2ElbowX: strokeX(r2, '::before'),
      lvl2AvatarCenterX: avatarCenterX(r2),
      lvl2BodyLeft: r2.querySelector(':scope > .body')!.getBoundingClientRect().left,
      lvl2Stem: stemStyle(r2),
      lvl3AvatarLeft: r3.querySelector(':scope > .avatar')!.getBoundingClientRect().left,
      lvl3ElbowX: strokeX(r3, '::before'),
      hasMoreInsideRows: Boolean(more?.querySelector('button.replies')),
      moreBorderLeft: moreBefore ? Number.parseFloat(moreBefore.borderLeftWidth) : 0,
      moreBorderBottom: moreBefore ? Number.parseFloat(moreBefore.borderBottomWidth) : 0,
      moreRadius: moreBefore ? Number.parseFloat(moreBefore.borderBottomLeftRadius) : 0,
      moreElbowX: more ? strokeX(more, '::before') : -1,
      r1AfterContent: r1After.content,
      r1AfterBorderLeft: Number.parseFloat(r1After.borderLeftWidth),
    }
  })

  expect(geometry.topStem.borderLeftWidth).toBeGreaterThan(0)
  expect(geometry.topStem.borderBottomWidth).toBe(0)
  expect(geometry.topStem.borderBottomLeftRadius).toBe(0)
  expect(Math.abs(geometry.topStem.strokeX - geometry.topAvatarCenterX)).toBeLessThanOrEqual(1.5)
  expect(Math.abs(geometry.lvl1ElbowX - geometry.topAvatarCenterX)).toBeLessThanOrEqual(1.5)
  expect(geometry.lvl1RowTop - geometry.topStem.bottomY).toBeLessThanOrEqual(1)
  expect(Math.abs(geometry.lvl1AvatarLeft - geometry.topBodyLeft)).toBeLessThanOrEqual(1)

  expect(geometry.lvl1Stem.borderLeftWidth).toBeGreaterThan(0)
  expect(geometry.lvl1Stem.borderBottomWidth).toBe(0)
  expect(geometry.lvl1Stem.borderBottomLeftRadius).toBe(0)
  expect(Math.abs(geometry.lvl1Stem.strokeX - geometry.lvl1AvatarCenterX)).toBeLessThanOrEqual(1.5)
  expect(Math.abs(geometry.lvl2ElbowX - geometry.lvl1AvatarCenterX)).toBeLessThanOrEqual(1.5)
  expect(Math.abs(geometry.lvl2AvatarLeft - geometry.lvl1BodyLeft)).toBeLessThanOrEqual(1)

  expect(geometry.lvl2Stem.borderLeftWidth).toBeGreaterThan(0)
  expect(geometry.lvl2Stem.borderBottomWidth).toBe(0)
  expect(geometry.lvl2Stem.borderBottomLeftRadius).toBe(0)
  expect(Math.abs(geometry.lvl2Stem.strokeX - geometry.lvl2AvatarCenterX)).toBeLessThanOrEqual(1.5)
  expect(Math.abs(geometry.lvl3ElbowX - geometry.lvl2AvatarCenterX)).toBeLessThanOrEqual(1.5)
  expect(Math.abs(geometry.lvl3AvatarLeft - geometry.lvl2BodyLeft)).toBeLessThanOrEqual(1)

  expect(geometry.hasMoreInsideRows).toBe(true)
  expect(geometry.moreBorderLeft).toBeGreaterThan(0)
  expect(geometry.moreBorderBottom).toBeGreaterThan(0)
  expect(geometry.moreRadius).toBeGreaterThan(0)
  expect(Math.abs(geometry.moreElbowX - geometry.topAvatarCenterX)).toBeLessThanOrEqual(1.5)
  expect(geometry.r1AfterContent).not.toBe('none')
  expect(geometry.r1AfterBorderLeft).toBeGreaterThan(0)
})
