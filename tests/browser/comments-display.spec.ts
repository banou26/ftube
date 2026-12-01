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

  const repliesToggle = firstComment.getByRole('button', { name: '2 replies', exact: true })
  await repliesToggle.click()
  const replyRows = firstComment.locator('.reply-list .reply-row')
  await expect(replyRows).toHaveCount(2)
  await expect(replyRows.nth(0).locator('[data-creator-heart="true"]')).toBeVisible()
  await expect(replyRows.nth(1).locator('[data-creator-heart="true"]')).toHaveCount(0)
  await expect(replyRows.nth(1).locator('.name.creator')).toBeVisible()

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

  const repliesToggle = firstComment.getByRole('button', { name: '2 replies', exact: true })
  await repliesToggle.click()
  await firstComment.getByRole('button', { name: 'View @reply1 profile', exact: true }).click()
  const replyCard = page.locator('[data-comment-profile-card="UC2"]')
  await expect(replyCard).toBeVisible()
  await expect(replyCard).toContainText('Reply Author')

  // Collapsing the reply thread removes the anchor and must close the floating card cleanly.
  await repliesToggle.click()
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

  await firstComment.getByRole('button', { name: '3 replies', exact: true }).click()

  const expandedStem = await readParentStem(firstComment)
  expect(expandedStem.content).not.toBe('none')
  expect(expandedStem.height).toBeGreaterThan(0)
  expect(expandedStem.borderLeftWidth).toBeGreaterThan(0)
  expect(expandedStem.borderBottomWidth).toBeGreaterThan(0)
  expect(expandedStem.borderBottomLeftRadius).toBeGreaterThan(0)

  const lvl1Row = firstComment.locator(':scope > .body > .replies-block > .reply-list > .reply-rows > .reply-row').nth(0)
  await expect(lvl1Row).toContainText('Level 1 reply')
  await expect(lvl1Row).toHaveClass(/has-replies/)
  const lvl1Stem = await readParentStem(lvl1Row)
  expect(lvl1Stem.content).not.toBe('none')
  expect(lvl1Stem.height).toBeGreaterThan(0)
  expect(lvl1Stem.borderLeftWidth).toBeGreaterThan(0)
  expect(lvl1Stem.borderBottomWidth).toBeGreaterThan(0)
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

  await lvl2Row.getByRole('button', { name: '1 reply', exact: true }).click()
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
  const lvl2Reopen = lvl1Row.locator(':scope > .body > .replies-block > button.replies')
  await expect(lvl2Reopen).toHaveAttribute('aria-expanded', 'false')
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
