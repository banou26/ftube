import type { Page } from '@playwright/test'

import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/live-chat-harness.tsx'

const openChat = async (page: Page) => {
  await page.goto('/privacy')
  const harness = page.locator('[data-live-chat-harness]')
  await expect(async () => {
    if (await harness.count() === 0) {
      await page.evaluate(async (path) => {
        const mod = await import(path) as typeof import('./fixtures/live-chat-harness')
        mod.mountLiveChatHarness()
      }, HARNESS)
    }
    await expect(harness).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })
  return harness
}

test('supports hide/show toggle, Top/Live view switching, pinned banner, emojis, reactions, and mentions', async ({ page }) => {
  const harness = await openChat(page)

  const chat = harness.getByRole('region', { name: 'Live chat' })
  await expect(chat).toBeVisible()
  await expect(chat.getByRole('region', { name: 'Pinned message' })).toContainText('Pinned by Streamer')
  await expect(chat.getByRole('region', { name: 'Pinned message' })).toContainText('Welcome to the stream')

  await expect(chat.locator('.log .mention.self')).toContainText('@viewer')
  await expect(chat.locator('.log .mention:not(.self)')).toContainText('@alice')

  // Distinct live chat card/row kinds & zero empty placeholders
  await expect(chat.locator("[data-chat-kind='sticker']")).toContainText('$5.00')
  await expect(chat.locator("[data-chat-kind='membership']")).toContainText('Member for 3 months')
  await expect(chat.locator("[data-chat-kind='gift']")).toContainText('sent a Treat!')
  await expect(chat.locator("[data-chat-kind='system']")).toContainText('Slow mode is active')

  // Ticker strip pill opens highlight detail banner and closes
  const ticker = chat.getByRole('region', { name: 'Chat highlights' })
  await expect(ticker).toContainText('$10.00')
  await ticker.getByRole('button', { name: /\$10\.00/ }).click()
  const tickerDetail = chat.getByRole('region', { name: 'Highlight detail' })
  await expect(tickerDetail).toContainText('Carol')
  await expect(tickerDetail).toContainText('Great stream today!')
  await tickerDetail.getByRole('button', { name: 'Close highlight' }).click()
  await expect(tickerDetail).toBeHidden()

  // Top Fan inline #1 badge & header button open Top fans leaderboard
  await chat.getByRole('button', { name: 'Top fan #1' }).click()
  const leaderboard = chat.getByRole('dialog', { name: 'Top fans' })
  await expect(leaderboard).toBeVisible()
  await expect(leaderboard).toContainText('Alice')
  await expect(leaderboard).toContainText('1,200 points')
  await expect(leaderboard).toContainText('Bob')
  await leaderboard.getByRole('button', { name: 'Close leaderboard' }).click()
  await expect(leaderboard).toBeHidden()

  await chat.getByRole('button', { name: 'Top fans' }).click()
  await expect(leaderboard).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(leaderboard).toBeHidden()
  await chat.getByRole('button', { name: 'Top fans' }).click()
  await expect(leaderboard).toBeVisible()
  await chat.getByRole('button', { name: 'Top fans' }).click()
  await expect(leaderboard).toBeHidden()

  // Live poll displays choices, accepts vote, updates percentages, and collapses/expands
  const poll = chat.getByRole('region', { name: 'Live poll' })
  await expect(poll).toContainText('Favorite player layout?')
  await poll.getByRole('button', { name: /Theater/ }).click()
  await expect.poll(() => page.evaluate(() => window.__liveChatHarness?.votes ?? [])).toEqual([
    { videoId: 'live-1', pollId: 'poll-1', voteParams: 'vote-theater' },
  ])
  await expect(poll.getByRole('button', { name: /Theater/ })).toHaveAttribute('data-selected', 'true')
  await expect(poll.getByRole('button', { name: /Theater/ })).toContainText('64%')
  await poll.getByRole('button', { name: 'Collapse poll' }).click()
  await expect(poll.getByRole('button', { name: /Theater/ })).toBeHidden()
  await poll.getByRole('button', { name: 'Expand poll' }).click()
  await expect(poll.getByRole('button', { name: /Theater/ })).toBeVisible()

  await page.setViewportSize({ width: 1280, height: 900 })
  const box = await chat.boundingBox()
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(480)

  await chat.getByRole('button', { name: 'Insert emoji' }).click()
  const picker = page.getByRole('dialog', { name: 'Emoji picker' })
  await expect(picker).toBeVisible()
  await picker.getByRole('button', { name: ':party:' }).click()
  await picker.getByRole('button', { name: 'Grinning face', exact: true }).click()
  await page.keyboard.press('Escape')
  const input = chat.getByPlaceholder('Chat…')
  await expect(input).toHaveValue(':party: 😀')

  await input.fill('')
  // Select the new draft as soon as the edit appears, before the next animation frame.
  // A late caret update must not collapse a viewer's selection or make typing append to the mention.
  const selection = await chat.getByRole('button', { name: 'Mention Alice' }).evaluate(async button => {
    const field = button.closest('[data-live-chat-harness]')!.querySelector<HTMLInputElement>('input[placeholder="Chat…"]')!
    if (!(button instanceof HTMLButtonElement)) throw new Error('Missing mention button')
    button.click()
    await Promise.resolve()
    field.select()
    await new Promise(resolve => requestAnimationFrame(resolve))
    return [field.selectionStart, field.selectionEnd]
  })
  await expect(input).toHaveValue('@alice ')
  expect(selection).toEqual([0, '@alice '.length])

  await input.fill('hi @bo')
  await input.click()
  const mentions = chat.getByRole('listbox', { name: 'Mention suggestions' })
  await expect(mentions).toBeVisible()
  await expect(mentions.getByRole('option')).toContainText('Bob')
  await input.press('Enter')
  await expect(input).toHaveValue('hi @bob_dev ')

  await input.press('Enter')
  await expect.poll(() => page.evaluate(() => window.__liveChatHarness?.sent ?? [])).toEqual(['hi @bob_dev'])

  // Author removal drops all messages by the moderated author
  await expect(chat.locator('.log')).toContainText('Welcome @alice!')
  await page.evaluate(() => window.__liveChatHarness?.pushPage({ removedAuthorIds: ['UCbob'] }))
  await expect(chat.locator('.log')).not.toContainText('Welcome @alice!')

  // Subscribers-only restriction hides compose input; Refresh unlocks into slow mode + local echo
  await page.evaluate(() => window.__liveChatHarness?.setRestricted(true))
  await expect(input).toBeHidden()
  const restrictionStatus = chat.getByRole('status')
  await expect(restrictionStatus).toContainText('Subscribers-only mode')
  await restrictionStatus.getByRole('button', { name: 'Refresh' }).click()
  await expect(chat.getByPlaceholder('Chat…')).toBeVisible()
  await expect(chat).toContainText('Slow mode (2s)')

  const unlockedInput = chat.getByPlaceholder('Chat…')
  await unlockedInput.fill('after unlock :party: 😀')
  await unlockedInput.press('Enter')
  await expect(chat.locator('.log')).toContainText('after unlock')
  await expect(chat.locator('.log .row', { hasText: 'after unlock' })).toHaveCount(1)
  const sendBtn = chat.locator('.compose .send-btn')
  await expect(sendBtn).toBeDisabled()
  await expect(sendBtn).toHaveText(/\ds/)
  await unlockedInput.fill('next')
  await expect(sendBtn).toHaveText('Send', { timeout: 5_000 })
  await expect(chat.locator('.log .row', { hasText: 'after unlock' })).toHaveCount(1)
  await expect(sendBtn).toBeEnabled()

  await chat.getByRole('button', { name: 'Reactions' }).click()
  const tray = chat.getByRole('group', { name: 'Local reactions' })
  await expect(tray).toBeVisible()
  await tray.getByRole('button', { name: 'React 🎉' }).click()
  await expect(chat.locator('.reaction-particle')).toContainText('🎉')

  await page.evaluate(() => window.__liveChatHarness?.clearPin())
  await expect(chat.getByRole('region', { name: 'Pinned message' })).toBeHidden()

  await chat.getByRole('button', { name: /Top chat/ }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Live chat' }).click()
  await expect(chat.getByText('Unfiltered message in Live chat')).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__liveChatHarness?.views ?? [])).toEqual(['TOP', 'TOP', 'ALL'])

  await chat.getByRole('button', { name: 'Hide chat' }).click()
  await expect(chat).toBeHidden()
  await expect.poll(() => page.evaluate(() => window.__liveChatHarness?.closedVideoIds ?? [])).toEqual(['live-1'])
  const showBtn = harness.getByRole('button', { name: 'Show chat' })
  await expect(showBtn).toBeVisible()
  await showBtn.click()
  await expect(harness.getByRole('region', { name: 'Live chat' })).toBeVisible()

  await page.evaluate(() => window.__liveChatHarness?.unmount())
  await expect.poll(() => page.evaluate(() => window.__liveChatHarness?.closedVideoIds ?? [])).toEqual(['live-1', 'live-1'])
})

test('makes avatars in live chat messages and pinned banner clickable channel links without breaking mentions', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  const harness = await openChat(page)

  const chat = harness.getByRole('region', { name: 'Live chat' })
  await expect(chat).toBeVisible()

  for (const id of ['UCalice', 'UCbob', 'UCsupporter', 'UCmember', 'UCdonor', 'UCpayer', 'UCowner']) {
    const link = chat.locator(`a.avatar-link[href="/channel/${id}"]`)
    await expect(link, `expected avatar link for ${id}`).toBeVisible()
  }

  await chat.getByRole('button', { name: 'Mention Alice' }).click()
  await expect(chat.getByPlaceholder('Chat…')).toHaveValue('@alice ')
})

test('a line in Arabic is read from the right, behind the name of who wrote it (APP-2475)', async ({ page }) => {
  const chat = (await openChat(page)).getByRole('region', { name: 'Live chat' })
  const text = 'مرحبا بكم!'
  await page.evaluate((text) => {
    window.__liveChatHarness?.pushPage({ items: [{ id: 'arabic', kind: 'TEXT', text, runs: [{ text }], author: { id: 'UCdave', name: 'Dave', handle: '@dave' } }] })
  }, text)
  const line = chat.locator('[data-chat-id="arabic"]').getByText(text)
  await expect(line).toHaveCSS('direction', 'rtl')
  const name = (await chat.locator('[data-chat-id="arabic"]').getByRole('button', { name: 'Mention Dave' }).boundingBox())!
  expect((await line.boundingBox())!.x).toBeGreaterThan(name.x + name.width)
})

test('a press reaches the line under it while new lines come in', async ({ page }) => {
  const harness = await openChat(page)
  const chat = harness.getByRole('region', { name: 'Live chat' })
  const say = (words: string) => page.evaluate((words) => {
    window.__liveChatHarness?.pushPage({
      items: Array.from({ length: 6 }, (_, index) => ({ id: `${words}-${index}`, kind: 'TEXT', text: `${words} ${index}`, runs: [{ text: `${words} ${index}` }], author: { id: 'UCdave', name: 'Dave', handle: '@dave' } })),
    })
  }, words)

  await chat.getByRole('button', { name: 'Mention Payer' }).hover()
  await page.mouse.down()
  await say('Hello')
  await page.waitForTimeout(300)
  await page.mouse.up()
  await expect(chat.getByPlaceholder('Chat…')).toHaveValue('@payer ')
  await expect(chat.getByText('Hello 5')).toBeVisible()

  // a press that lasts does not hold the chat back
  await page.mouse.down()
  await say('Bye')
  await expect(chat.getByText('Bye 5')).toBeVisible({ timeout: 3_000 })
  await page.mouse.up()
})

test('the chat stays at its newest line when the browser goes back to a place it left, but not when the reader does', async ({ page }) => {
  const chat = (await openChat(page)).getByRole('region', { name: 'Live chat' })
  const long = 'A message of a few lines. '.repeat(8)
  const goBack = (said: string[][], reader?: string) => chat.locator('.log').evaluate(async (log, { said, long, reader }) => {
    // Safari has none
    log.style.overflowAnchor = 'none'
    const say = async (texts: string[]) => {
      const items = texts.map(text => ({ id: `${Math.random()}`, kind: 'TEXT', text, runs: [{ text }], author: { id: 'UCdave', name: 'Dave', handle: '@dave' } }))
      window.__liveChatHarness?.pushPage({ items })
      while (!log.querySelector(`[data-chat-id='${items.at(-1)!.id}']`)) await new Promise(requestAnimationFrame)
    }
    for (const texts of said) await say(texts)
    const place = log.scrollTop
    await say([long])
    if (reader) log.dispatchEvent(new Event(reader))
    log.scrollTop = place
  }, { said, long, reader })
  const latest = chat.getByRole('button', { name: 'Jump to latest', exact: true })

  // as Safari on an iPhone, when two lines come close together. The second time it was the browser that scrolled there, as the
  // list, which holds 250 lines, lost a long one at its top
  for (const said of [[[long]], [[long, ...Array<string>(249).fill('Hi')], ['Hi']]]) {
    await goBack(said)
    await page.waitForTimeout(500)
    await expect(latest).toHaveCount(0)
    expect(await chat.locator('.log').evaluate(log => log.scrollHeight - log.clientHeight - log.scrollTop)).toBeLessThan(2)
  }

  for (const reader of ['wheel', 'touchmove']) {
    await goBack([[long]], reader)
    await latest.click()
    await expect(latest).toHaveCount(0)
  }
})

test('opens reactions tray vertically above trigger on hover, collapses on leave, and toggles pin on click', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  const harness = await openChat(page)

  const chat = harness.getByRole('region', { name: 'Live chat' })
  const toggle = chat.getByRole('button', { name: 'Reactions' })
  const tray = chat.getByRole('group', { name: 'Local reactions' })
  await expect(toggle).toBeVisible()
  await expect(tray).toHaveCount(0)

  await toggle.hover()
  await expect(tray).toBeVisible()

  const toggleBox = await toggle.boundingBox()
  const trayBox = await tray.boundingBox()
  expect(toggleBox).not.toBeNull()
  expect(trayBox).not.toBeNull()
  expect(trayBox!.height).toBeGreaterThan(trayBox!.width * 2)
  expect(trayBox!.y + trayBox!.height).toBeLessThanOrEqual(toggleBox!.y + 2)

  const pickBoxes = await tray.locator('.reaction-pick').evaluateAll(els =>
    els.map(el => {
      const r = el.getBoundingClientRect()
      return { y: r.y + r.height / 2, x: r.x + r.width / 2 }
    }),
  )
  expect(pickBoxes.length).toBe(5)
  for (let i = 1; i < pickBoxes.length; i++) {
    expect(pickBoxes[i]!.y).toBeGreaterThan(pickBoxes[i - 1]!.y)
  }

  await tray.getByRole('button', { name: 'React ❤️' }).click()
  await expect(chat.locator('.reaction-particle')).toContainText('❤️')

  await chat.locator('.head').hover()
  await expect(tray).toHaveCount(0)

  await toggle.click()
  await expect(tray).toBeVisible()
  await chat.locator('.head').hover()
  await expect(tray).toBeVisible()

  await toggle.click()
  await expect(tray).toHaveCount(0)

  // Keyboard flow: toggle comes before tray in DOM so Tab moves into tray, Escape closes and refocuses toggle
  await toggle.focus()
  await page.keyboard.press('Enter')
  await expect(tray).toBeVisible()
  await page.keyboard.press('Tab')
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('.reaction-tray') !== null)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(tray).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => document.activeElement?.classList.contains('reaction-toggle') ?? false)).toBe(true)

  // Hover-only Escape dismisses the tray without stopping Escape from reaching page listeners
  await chat.locator('.head').hover()
  await page.evaluate(() => {
    ;(window as unknown as { __escCount?: number }).__escCount = 0
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') (window as unknown as { __escCount: number }).__escCount += 1
    })
  })
  await toggle.hover()
  await expect(tray).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tray).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => (window as unknown as { __escCount?: number }).__escCount ?? 0)).toBe(1)

  // Clicking outside a pinned tray closes it
  await toggle.click()
  await expect(tray).toBeVisible()
  await chat.locator('.head').click()
  await expect(tray).toHaveCount(0)
})
