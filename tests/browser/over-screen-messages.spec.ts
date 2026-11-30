import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/live-chat-harness.tsx'
const OVERLAY_STORAGE_KEY = 'yt-client:over-screen-messages'

let seedCounter = 0

const mountHarness = async (
  page: import('@playwright/test').Page,
  storedSettings?: Record<string, unknown>,
  options?: { withPlayerStage?: boolean, withCaptionCue?: boolean, wideStage?: boolean, withPlayerCaptions?: boolean },
) => {
  if (storedSettings) {
    const seedKey = `live-chat-seed:${++seedCounter}:${Date.now()}`
    await page.addInitScript(
      ({ key, value, seed }) => {
        if (window !== top) return
        if (sessionStorage.getItem(seed)) return
        sessionStorage.setItem(seed, '1')
        localStorage.setItem(key, JSON.stringify(value))
      },
      { key: OVERLAY_STORAGE_KEY, value: storedSettings, seed: seedKey },
    )
  }
  await page.goto('/privacy')
  const harness = page.locator('[data-live-chat-harness]')
  await expect(async () => {
    if (await harness.count() === 0) {
      await page.evaluate(async ({ path, mountOptions }) => {
        const mod = await import(path) as typeof import('./fixtures/live-chat-harness')
        mod.mountLiveChatHarness(mountOptions)
      }, { path: HARNESS, mountOptions: options ?? {} })
    }
    await expect(harness).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })
  return harness
}

const pickMenuOption = async (
  page: import('@playwright/test').Page,
  panel: import('@playwright/test').Locator,
  label: string,
  optionLabel: string,
) => {
  await panel.getByRole('combobox', { name: label, exact: true }).click()
  const listbox = page.getByRole('listbox', { name: label, exact: true })
  await expect(listbox).toBeVisible()
  await listbox.getByRole('option', { name: optionLabel, exact: true }).click()
  await expect(listbox).toHaveCount(0)
}

type OverlayRect = { id: string, left: number, top: number, right: number, bottom: number }

// Layout boxes, which ignore the animations' transforms, of the messages not waiting hidden for room.
const visibleOverlayRects = (overlay: import('@playwright/test').Locator): Promise<OverlayRect[]> =>
  overlay.locator('[data-overlay-item]').evaluateAll((els) =>
    els.filter((el) => getComputedStyle(el).visibility !== 'hidden').map((el) => {
      const node = el as HTMLElement
      return {
        id: node.getAttribute('data-overlay-item') ?? '',
        left: node.offsetLeft,
        top: node.offsetTop,
        right: node.offsetLeft + node.offsetWidth,
        bottom: node.offsetTop + node.offsetHeight,
      }
    }))

const expectNoOverlap = (rects: OverlayRect[]) => {
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i]!
      const b = rects[j]!
      const overlaps = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
      expect(overlaps, `${a.id} covers ${b.id}`).toBe(false)
    }
  }
}

// Every item the harness pushes in one page answers one poll, so each becomes its own overlay event.
const pushMessages = (page: import('@playwright/test').Page, messages: { id: string, text: string }[]) =>
  page.evaluate((list) => {
    for (const { id, text } of list) {
      window.__liveChatHarness?.pushPage({
        items: [{ id, kind: 'TEXT', text, runs: [{ text }], author: { id: `UC-${id}`, name: id, handle: `@${id}` } }],
      })
    }
  }, messages)

const BUSY_SETTINGS = {
  enabled: true,
  slowModeMs: 0,
  displayTimeMode: 'manual',
  displayTimeSec: 15,
  textAnimation: 'none',
  capsAnimation: 'none',
  questionAnimation: 'none',
  exclamationAnimation: 'none',
  emojiAnimation: 'none',
  fontSizePx: 16,
  showAvatar: false,
  showAuthor: false,
  horizontalAlign: 'center',
}

test('projects incremental chat and emoji-only messages over the screen with customizable settings and moderation cleanup', async ({ page }) => {
  const harness = await mountHarness(page)
  const chat = harness.getByRole('region', { name: 'Live chat' })
  await expect(chat).toBeVisible()

  const toggleBtn = chat.getByRole('button', { name: 'Over-screen chat messages', exact: true })
  const customizeBtn = chat.getByRole('button', { name: 'Customize over-screen messages', exact: true })
  await expect(toggleBtn).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('[data-over-screen-overlay="true"]')).toHaveCount(0)

  // Enabling over-screen messages mounts the non-interactive viewport overlay without replaying initial history.
  await toggleBtn.click()
  await expect(toggleBtn).toHaveAttribute('aria-pressed', 'true')
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay).toBeVisible()
  await expect(overlay).toHaveCSS('pointer-events', 'none')
  await expect(overlay.locator('[data-overlay-item]')).toHaveCount(0)

  // Open customize panel and verify Preview messages spawns items, then close with Escape.
  await customizeBtn.click()
  const panel = chat.getByRole('dialog', { name: 'Over-screen chat messages' })
  await expect(panel).toBeVisible()

  await pickMenuOption(page, panel, 'Text animation', 'Shake')
  await pickMenuOption(page, panel, 'Emoji-only animation', 'Shatter')
  await pickMenuOption(page, panel, 'ALL CAPS', 'Pop in')
  await pickMenuOption(page, panel, 'Questions', 'Fade')
  await pickMenuOption(page, panel, 'Exclamations', 'Bounce')
  await pickMenuOption(page, panel, 'Overlay font', 'Monospace')
  await panel.getByRole('button', { name: 'Preview messages', exact: true }).click()
  await expect(panel.getByRole('button', { name: 'Stop preview', exact: true })).toHaveAttribute('aria-pressed', 'true')

  await expect(overlay.locator('[data-overlay-kind="normal"][data-overlay-animation="shake"]').first()).toBeVisible()
  await expect(overlay.locator('[data-overlay-kind="caps"][data-overlay-animation="pop"]')).toHaveCount(1)
  await expect(overlay.locator('[data-overlay-kind="question"][data-overlay-animation="fade"]')).toHaveCount(1)
  await expect(overlay.locator('[data-overlay-kind="exclamation"][data-overlay-animation="bounce"]')).toHaveCount(1)
  await expect(overlay.locator('[data-overlay-kind="emoji-only"][data-overlay-animation="shatter"]')).toHaveCount(1)
  await expect(overlay).toHaveAttribute('data-font-family', 'mono')

  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(overlay.locator('[data-overlay-preview="true"]')).toHaveCount(0)

  // Live pushed text, Unicode emoji-only, and self-sent messages render over-screen.
  await page.evaluate(() => {
    window.__liveChatHarness?.pushPage({
      items: [
        {
          id: 'live-text-1',
          kind: 'TEXT',
          text: 'HYPE IN CHAT!',
          runs: [{ text: 'HYPE IN CHAT!' }],
          author: { id: 'UCalice', name: 'Alice', handle: '@alice' },
        },
        {
          id: 'live-emoji-1',
          kind: 'TEXT',
          text: '🔥🔥🔥',
          runs: [{ text: '🔥🔥🔥' }],
          author: { id: 'UCbob', name: 'Bob', handle: '@bob' },
        },
        {
          id: 'live-mod-target',
          kind: 'TEXT',
          text: 'Temporary spam message',
          runs: [{ text: 'Temporary spam message' }],
          author: { id: 'UCspam', name: 'Spammer', handle: '@spammer' },
        },
      ],
    })
  })

  await expect(overlay.locator('[data-overlay-item="live-text-1"]')).toContainText('HYPE IN CHAT!')
  await expect(overlay.locator('[data-overlay-item="live-text-1"]')).toHaveAttribute('data-overlay-kind', 'caps')
  await expect(overlay.locator('[data-overlay-item="live-emoji-1"]')).toHaveAttribute('data-overlay-kind', 'emoji-only')
  await expect(overlay.locator('[data-overlay-item="live-mod-target"]')).toBeVisible()

  // Moderation removal immediately removes the deleted message from the overlay too.
  await page.evaluate(() => {
    window.__liveChatHarness?.pushPage({
      items: [],
      removedIds: ['live-mod-target'],
    })
  })
  await expect(overlay.locator('[data-overlay-item="live-mod-target"]')).toHaveCount(0)

  // Viewer's own sent chat appears immediately on screen.
  const input = chat.locator('form.compose input')
  await input.fill('viewer wave!')
  await chat.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(overlay.locator('[data-overlay-item]')).toContainText(['viewer wave!'])

  // Settings persist across reload in localStorage.
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, unknown>, OVERLAY_STORAGE_KEY)
  expect(stored.enabled).toBe(true)
  expect(stored.textAnimation).toBe('shake')
  expect(stored.emojiAnimation).toBe('shatter')
  expect(stored.capsAnimation).toBe('pop')
  expect(stored.questionAnimation).toBe('fade')
  expect(stored.exclamationAnimation).toBe('bounce')
  expect(stored.fontFamily).toBe('mono')

  const reloadedHarness = await mountHarness(page)
  const reloadedChat = reloadedHarness.getByRole('region', { name: 'Live chat' })
  await expect(reloadedChat.getByRole('button', { name: 'Over-screen chat messages', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('[data-over-screen-overlay="true"]')).toHaveAttribute('data-text-animation', 'shake')

  // Disabling immediately clears active overlay items.
  await reloadedChat.getByRole('button', { name: 'Over-screen chat messages', exact: true }).click()
  await expect(page.locator('[data-over-screen-overlay="true"]')).toHaveCount(0)
})

test('keeps over-screen messages active after closing the live chat panel and stops them once turned off after reopening', async ({ page }) => {
  const harness = await mountHarness(page)
  const chat = harness.getByRole('region', { name: 'Live chat' })
  const toggleBtn = chat.getByRole('button', { name: 'Over-screen chat messages', exact: true })

  await toggleBtn.click()
  await expect(toggleBtn).toHaveAttribute('aria-pressed', 'true')
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay).toBeVisible()

  await page.evaluate(() => {
    window.__liveChatHarness?.pushPage({
      items: [
        {
          id: 'before-close-msg',
          kind: 'TEXT',
          text: 'Visible before hiding',
          runs: [{ text: 'Visible before hiding' }],
          author: { id: 'UCalice', name: 'Alice', handle: '@alice' },
        },
      ],
    })
  })
  const beforeCloseItem = overlay.locator('[data-overlay-item="before-close-msg"]')
  await expect(beforeCloseItem).toBeVisible()
  await beforeCloseItem.evaluate((el) => {
    el.setAttribute('data-persist-marker', 'same-node')
  })

  // Closing the chat panel hides it without remounting or replaying active overlay items
  await chat.getByRole('button', { name: 'Hide chat', exact: true }).click()
  await expect(chat).toBeHidden()
  const showBtn = harness.getByRole('button', { name: 'Show chat', exact: true })
  await expect(showBtn).toBeVisible()
  await expect(overlay).toBeVisible()
  await expect(beforeCloseItem).toHaveCount(1)
  await expect(beforeCloseItem).toHaveAttribute('data-persist-marker', 'same-node')

  await page.evaluate(() => {
    window.__liveChatHarness?.pushPage({
      items: [
        {
          id: 'after-close-msg',
          kind: 'TEXT',
          text: 'Still streaming while closed',
          runs: [{ text: 'Still streaming while closed' }],
          author: { id: 'UCbob', name: 'Bob', handle: '@bob' },
        },
      ],
    })
  })
  const afterCloseItem = overlay.locator('[data-overlay-item="after-close-msg"]')
  await expect(afterCloseItem).toContainText('Still streaming while closed')
  await afterCloseItem.evaluate((el) => {
    el.setAttribute('data-persist-marker', 'still-same')
  })
  expect(await page.evaluate(() => window.__liveChatHarness?.closedVideoIds ?? [])).toEqual([])

  // Reopening chat keeps Over-screen enabled without replaying active items, and turning it off stops subsequent overlay messages
  await showBtn.click()
  const reopenedChat = harness.getByRole('region', { name: 'Live chat' })
  const reopenedToggle = reopenedChat.getByRole('button', { name: 'Over-screen chat messages', exact: true })
  await expect(reopenedChat).toBeVisible()
  await expect(afterCloseItem).toHaveCount(1)
  await expect(afterCloseItem).toHaveAttribute('data-persist-marker', 'still-same')
  await expect(reopenedToggle).toHaveAttribute('aria-pressed', 'true')
  await expect(reopenedChat.locator('.log')).toContainText('Still streaming while closed')

  await reopenedToggle.click()
  await expect(reopenedToggle).toHaveAttribute('aria-pressed', 'false')
  await expect(overlay).toHaveCount(0)

  await page.evaluate(() => {
    window.__liveChatHarness?.pushPage({
      items: [
        {
          id: 'after-disable-msg',
          kind: 'TEXT',
          text: 'Panel only after disabling',
          runs: [{ text: 'Panel only after disabling' }],
          author: { id: 'UCalice', name: 'Alice', handle: '@alice' },
        },
      ],
    })
  })
  await expect(reopenedChat.locator('.log')).toContainText('Panel only after disabling')
  await expect(overlay).toHaveCount(0)
})

test('independently toggles over-screen avatars and usernames, migrates legacy showAuthor, and toggles style-by-type', async ({ page }) => {
  // Legacy persisted state without showAvatar migrates showAvatar from showAuthor.
  const harness = await mountHarness(page, { enabled: true, showAuthor: false })
  const chat = harness.getByRole('region', { name: 'Live chat' })
  await chat.getByRole('button', { name: 'Customize over-screen messages', exact: true }).click()
  const panel = chat.getByRole('dialog', { name: 'Over-screen chat messages' })
  const avatarsToggle = panel.getByLabel('Show avatars', { exact: true })
  const usernamesToggle = panel.getByLabel('Show usernames', { exact: true })
  await expect(avatarsToggle).not.toBeChecked()
  await expect(usernamesToggle).not.toBeChecked()

  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay).toBeVisible()

  const avatarUri = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="10" fill="#3ea6ff"/></svg>',
  )
  await page.evaluate((avatar) => {
    window.__liveChatHarness?.pushPage({
      items: [
        {
          id: 'perm-1',
          kind: 'TEXT',
          text: 'Avatar and name test?',
          runs: [{ text: 'Avatar and name test?' }],
          author: { id: 'UCimg', name: 'Mina', handle: '@mina', avatar },
        },
        {
          id: 'perm-2',
          kind: 'TEXT',
          text: 'Fallback avatar check',
          runs: [{ text: 'Fallback avatar check' }],
          author: { id: 'UCnoimg', name: 'Bob', handle: '@bob' },
        },
      ],
    })
  }, avatarUri)

  const itemWithImg = overlay.locator('[data-overlay-item="perm-1"]')
  const itemFallback = overlay.locator('[data-overlay-item="perm-2"]')
  await expect(itemWithImg).toBeVisible()
  await expect(itemWithImg.locator('.overlay-avatar')).toHaveCount(0)
  await expect(itemWithImg.locator('.overlay-author')).toHaveCount(0)
  await expect(itemWithImg).toHaveAttribute('data-overlay-kind', 'question')
  await expect(itemWithImg).toHaveAttribute('data-overlay-animation', 'bounce')

  // Enable only Show avatars: renders avatar image and initial fallback without usernames.
  await avatarsToggle.check()
  await expect(avatarsToggle).toBeChecked()
  await expect(usernamesToggle).not.toBeChecked()
  await expect(itemWithImg.locator('img.overlay-avatar')).toHaveCount(1)
  await expect(itemWithImg.locator('.overlay-author')).toHaveCount(0)
  await expect(itemFallback.locator('.overlay-avatar.fallback')).toHaveText('B')
  await expect(itemFallback.locator('.overlay-author')).toHaveCount(0)

  // Turn avatars off and usernames on: renders usernames without avatars.
  await avatarsToggle.uncheck()
  await usernamesToggle.check()
  await expect(itemWithImg.locator('.overlay-avatar')).toHaveCount(0)
  await expect(itemWithImg.locator('.overlay-author')).toHaveText('Mina')
  await expect(itemFallback.locator('.overlay-avatar')).toHaveCount(0)
  await expect(itemFallback.locator('.overlay-author')).toHaveText('Bob')

  // Enable both together: both avatar and username render.
  await avatarsToggle.check()
  await expect(itemWithImg.locator('img.overlay-avatar')).toHaveCount(1)
  await expect(itemWithImg.locator('.overlay-author')).toHaveText('Mina')

  // Disabling Style by message type hides per-type selects and uses Text animation for questions.
  const styleByTypeToggle = panel.getByLabel('Style by message type', { exact: true })
  await expect(panel.getByLabel('Questions', { exact: true })).toBeVisible()
  await styleByTypeToggle.uncheck()
  await expect(panel.getByLabel('Questions', { exact: true })).toHaveCount(0)

  await panel.getByRole('button', { name: 'Preview messages', exact: true }).click()
  const previewQuestion = overlay.locator('[data-overlay-kind="question"]').last()
  await expect(previewQuestion).toHaveAttribute('data-overlay-animation', 'scroll')
})

test('animates over-screen animation menu items live, preserves Escape layering, and respects prefers-reduced-motion', async ({ page }) => {
  const harness = await mountHarness(page)
  const chat = harness.getByRole('region', { name: 'Live chat' })
  await chat.getByRole('button', { name: 'Customize over-screen messages', exact: true }).click()
  const panel = chat.getByRole('dialog', { name: 'Over-screen chat messages' })
  await expect(panel).toBeVisible()

  const textCombo = panel.getByRole('combobox', { name: 'Text animation', exact: true })
  await textCombo.click()
  const textList = page.getByRole('listbox', { name: 'Text animation', exact: true })
  await expect(textList).toBeVisible()

  const textAnimations = await textList.locator('[data-preview-animation]').evaluateAll((els) =>
    els.map((el) => ({
      kind: el.getAttribute('data-preview-animation'),
      animationName: getComputedStyle(el).animationName,
    })),
  )
  expect(textAnimations.map((entry) => entry.kind)).toEqual(['scroll', 'shake', 'pop', 'bounce', 'fade'])
  expect(textAnimations.every((entry) => entry.animationName && entry.animationName !== 'none')).toBe(true)
  expect(new Set(textAnimations.map((entry) => entry.animationName)).size).toBe(5)

  // First Escape closes only the listbox and keeps the panel open with focus restored to the trigger.
  await page.keyboard.press('Escape')
  await expect(textList).toHaveCount(0)
  await expect(panel).toBeVisible()
  await expect(textCombo).toBeFocused()

  // Emoji-only and per-type selectors also preview animations inside their options.
  await panel.getByRole('combobox', { name: 'Emoji-only animation', exact: true }).click()
  const emojiList = page.getByRole('listbox', { name: 'Emoji-only animation', exact: true })
  await expect(emojiList).toBeVisible()
  const emojiAnimations = await emojiList.locator('[data-preview-animation]').evaluateAll((els) =>
    els.map((el) => ({
      kind: el.getAttribute('data-preview-animation'),
      animationName: getComputedStyle(el).animationName,
    })),
  )
  const burstAnim = emojiAnimations.find((entry) => entry.kind === 'burst')?.animationName
  const shatterAnim = emojiAnimations.find((entry) => entry.kind === 'shatter')?.animationName
  expect(burstAnim && burstAnim !== 'none').toBe(true)
  expect(shatterAnim && shatterAnim !== 'none').toBe(true)
  expect(burstAnim).not.toBe(shatterAnim)

  await page.keyboard.press('Escape')
  await expect(emojiList).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)

  await chat.getByRole('button', { name: 'Customize over-screen messages', exact: true }).click()
  await expect(panel).toBeVisible()
  await panel.getByRole('combobox', { name: 'Questions', exact: true }).click()
  const questionList = page.getByRole('listbox', { name: 'Questions', exact: true })
  await expect(questionList).toBeVisible()
  const questionNames = await questionList.locator('[data-preview-animation]').evaluateAll((els) =>
    els.map((el) => getComputedStyle(el).animationName),
  )
  expect(questionNames.every((name) => name && name !== 'none')).toBe(true)
  await page.keyboard.press('Escape')

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await textCombo.click()
  await expect(textList).toBeVisible()
  const reducedNames = await textList.locator('[data-preview-animation]').evaluateAll((els) =>
    els.map((el) => getComputedStyle(el).animationName),
  )
  expect(reducedNames).toEqual(['none', 'none', 'none', 'none', 'none'])
  await page.keyboard.press('Escape')

  // Font style selector renders each option and selected trigger in its own font family.
  const fontCombo = panel.getByRole('combobox', { name: 'Overlay font', exact: true })
  await fontCombo.click()
  const fontList = page.getByRole('listbox', { name: 'Overlay font', exact: true })
  await expect(fontList).toBeVisible()
  const fontSamples = await fontList.locator('[data-font-family]').evaluateAll((els) =>
    els.map((el) => ({
      value: el.getAttribute('data-font-family'),
      fontFamily: getComputedStyle(el).fontFamily.toLowerCase(),
    })),
  )
  expect(fontSamples.find((s) => s.value === 'system')?.fontFamily).toContain('roboto')
  expect(fontSamples.find((s) => s.value === 'rounded')?.fontFamily).toContain('rounded')
  expect(fontSamples.find((s) => s.value === 'mono')?.fontFamily).toContain('monospace')
  expect(fontSamples.find((s) => s.value === 'serif')?.fontFamily).toContain('georgia')
  expect(fontSamples.find((s) => s.value === 'display')?.fontFamily).toContain('impact')

  await fontList.getByRole('option', { name: 'Serif', exact: true }).click()
  await expect(fontList).toHaveCount(0)
  const triggerFont = await fontCombo.locator('.trigger-label').evaluate((el) => getComputedStyle(el).fontFamily.toLowerCase())
  expect(triggerFont).toContain('georgia')

  // Keyboard navigation on PreviewSelect: ArrowDown opens listbox, End/Home and typeahead move option focus, Enter selects.
  await textCombo.focus()
  await page.keyboard.press('ArrowDown')
  await expect(textList).toBeVisible()
  await page.keyboard.press('End')
  await expect(textList.getByRole('option', { name: 'Off', exact: true })).toBeFocused()
  await page.keyboard.press('Home')
  await expect(textList.getByRole('option', { name: 'Scroll across', exact: true })).toBeFocused()
  await page.keyboard.press('b')
  await expect(textList.getByRole('option', { name: 'Bounce', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(textList).toHaveCount(0)
  await expect(textCombo).toHaveAttribute('data-value', 'bounce')
  await expect(textCombo).toBeFocused()
})

test('organizes Over-screen settings into collapsible sections with sticky footer and temporary live preview', async ({ page }) => {
  const harness = await mountHarness(page)
  const chat = harness.getByRole('region', { name: 'Live chat' })
  const headerToggle = chat.getByRole('button', { name: 'Over-screen chat messages', exact: true })
  await chat.getByRole('button', { name: 'Customize over-screen messages', exact: true }).click()
  const panel = chat.getByRole('dialog', { name: 'Over-screen chat messages' })
  await expect(panel).toBeVisible()

  const enableCheckbox = panel.getByLabel('Enable over-screen messages', { exact: true })
  await expect(enableCheckbox).not.toBeChecked()

  const filtersSection = panel.locator('details.over-screen-section').filter({ hasText: 'Which messages appear' })
  const appearanceSection = panel.locator('details.over-screen-section').filter({ hasText: 'Appearance' })
  const animationSection = panel.locator('details.over-screen-section').filter({ hasText: 'Animation' })
  const layoutSection = panel.locator('details.over-screen-section').filter({ hasText: 'On-screen layout' })
  await expect(panel.locator('details.over-screen-section > summary'))
    .toHaveText(['Which messages appear', 'Appearance', 'Animation', 'On-screen layout'])
  await expect(filtersSection).toHaveAttribute('open', '')
  await expect(appearanceSection).toHaveAttribute('open', '')
  await expect(animationSection).toHaveAttribute('open', '')
  await expect(layoutSection).toHaveAttribute('open', '')
  await expect(layoutSection.getByRole('group', { name: 'Vertical position', exact: true })).toBeVisible()
  await expect(layoutSection.getByRole('group', { name: 'Horizontal alignment', exact: true })).toBeVisible()
  await expect(layoutSection.getByLabel('Keep clear of subtitles', { exact: true })).toBeVisible()
  await expect(appearanceSection.getByRole('group', { name: 'Vertical position', exact: true })).toHaveCount(0)
  await expect(animationSection).toContainText(/ALL CAPS, questions, and exclamations/)

  // Collapsing and reopening a section works cleanly while footer actions stay visible.
  await filtersSection.locator('> summary').click()
  await expect(filtersSection).not.toHaveAttribute('open', '')
  await filtersSection.locator('> summary').click()
  await expect(filtersSection).toHaveAttribute('open', '')

  const previewBtn = panel.getByRole('button', { name: 'Preview messages', exact: true })
  const resetBtn = panel.getByRole('button', { name: 'Reset to defaults', exact: true })
  await expect(previewBtn).toBeVisible()
  await expect(resetBtn).toBeVisible()

  // Preview activates temporary samples without enabling over-screen messages permanently.
  await previewBtn.click()
  const stopBtn = panel.getByRole('button', { name: 'Stop preview', exact: true })
  await expect(stopBtn).toHaveAttribute('aria-pressed', 'true')
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay).toBeVisible()
  expect(await overlay.locator('[data-overlay-preview="true"]').count()).toBeGreaterThan(3)
  await expect(enableCheckbox).not.toBeChecked()
  await expect(headerToggle).toHaveAttribute('aria-pressed', 'false')

  // Live preview immediately reflects edits to animation and font controls.
  await pickMenuOption(page, panel, 'Text animation', 'Fade')
  await pickMenuOption(page, panel, 'Overlay font', 'Monospace')
  await expect(overlay).toHaveAttribute('data-font-family', 'mono')
  await expect(overlay.locator('[data-overlay-kind="normal"][data-overlay-animation="fade"]').first()).toBeVisible()

  // Reset to defaults restores defaults and stops temporary preview without flipping enabled.
  await resetBtn.click()
  await expect(panel.getByRole('button', { name: 'Preview messages', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await expect(overlay).toHaveCount(0)
  await expect(panel.getByRole('combobox', { name: 'Text animation', exact: true })).toHaveAttribute('data-value', 'scroll')
  await expect(enableCheckbox).not.toBeChecked()

  // Closing via Stop preview, close button (X), and Escape all clear temporary preview without persisting enabled.
  await panel.getByRole('button', { name: 'Preview messages', exact: true }).click()
  await expect(overlay.locator('[data-overlay-preview="true"]').first()).toBeVisible()
  await panel.getByRole('button', { name: 'Stop preview', exact: true }).click()
  await expect(overlay).toHaveCount(0)

  await panel.getByRole('button', { name: 'Preview messages', exact: true }).click()
  await expect(overlay.locator('[data-overlay-preview="true"]').first()).toBeVisible()
  await panel.getByRole('button', { name: 'Close over-screen settings', exact: true }).click()
  await expect(panel).toHaveCount(0)
  await expect(overlay).toHaveCount(0)
  await expect(headerToggle).toHaveAttribute('aria-pressed', 'false')

  const storedBeforeReload = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, unknown>, OVERLAY_STORAGE_KEY)
  expect(storedBeforeReload.enabled).toBe(false)

  await mountHarness(page)
  await expect(page.locator('[data-over-screen-overlay="true"]')).toHaveCount(0)
})

test('supports Automatic reading duration and Manual fixed Display duration across preview and reload', async ({ page }) => {
  const harness = await mountHarness(page)
  const chat = harness.getByRole('region', { name: 'Live chat' })
  await chat.getByRole('button', { name: 'Customize over-screen messages', exact: true }).click()
  const panel = chat.getByRole('dialog', { name: 'Over-screen chat messages' })

  const displayTimeGroup = panel.getByRole('group', { name: 'Message display time', exact: true })
  const autoBtn = displayTimeGroup.getByRole('button', { name: 'Automatic', exact: true })
  const manualBtn = displayTimeGroup.getByRole('button', { name: 'Manual', exact: true })
  await expect(autoBtn).toHaveAttribute('aria-pressed', 'true')
  await expect(panel.getByLabel('Display duration', { exact: true })).toHaveCount(0)

  await pickMenuOption(page, panel, 'Text animation', 'Pop in')
  await panel.getByRole('button', { name: 'Preview messages', exact: true }).click()
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay).toBeVisible()

  const shortMs = Number(await overlay.locator('[data-overlay-item="preview-short"]').getAttribute('data-overlay-duration-ms'))
  const longMs = Number(await overlay.locator('[data-overlay-item="preview-long"]').getAttribute('data-overlay-duration-ms'))
  const emojiMs = Number(await overlay.locator('[data-overlay-item="preview-emoji"]').getAttribute('data-overlay-duration-ms'))
  expect(longMs).toBeGreaterThan(shortMs)
  expect(longMs).toBeGreaterThan(emojiMs)

  // Manual mode shows Display duration slider and applies exact duration to preview and newly spawned items
  // while leaving already-spawned live items aligned with their active removal timers.
  await manualBtn.click()
  await expect(manualBtn).toHaveAttribute('aria-pressed', 'true')
  const durationSlider = panel.getByLabel('Display duration', { exact: true })
  await expect(durationSlider).toBeVisible()
  await durationSlider.fill('12')
  await durationSlider.dispatchEvent('input')
  await panel.getByLabel('Enable over-screen messages', { exact: true }).check()
  // A live message that finds every spot taken by the preview's samples is skipped, so each push runs without them.
  const previewToggle = (name: 'Preview messages' | 'Stop preview') => panel.getByRole('button', { name, exact: true }).click()
  await previewToggle('Stop preview')

  await page.evaluate(() => {
    window.__liveChatHarness?.pushPage({
      items: [{
        id: 'duration-active-12s',
        kind: 'TEXT',
        text: 'Active live duration twelve seconds',
        runs: [{ text: 'Active live duration twelve seconds' }],
        author: { id: 'UCalice', name: 'Alice', handle: '@alice' },
      }],
    })
  })
  const activeItem = overlay.locator('[data-overlay-item="duration-active-12s"]')
  await expect(activeItem).toHaveAttribute('data-overlay-duration-ms', '12000')

  await durationSlider.fill('15')
  await durationSlider.dispatchEvent('input')
  await previewToggle('Preview messages')

  await expect(overlay.locator('[data-overlay-item="preview-short"]')).toHaveAttribute('data-overlay-duration-ms', '15000')
  await expect(overlay.locator('[data-overlay-item="preview-long"]')).toHaveAttribute('data-overlay-duration-ms', '15000')
  await expect(activeItem).toHaveAttribute('data-overlay-duration-ms', '12000')
  await previewToggle('Stop preview')

  await page.evaluate(() => {
    window.__liveChatHarness?.pushPage({
      items: [{
        id: 'duration-new-15s',
        kind: 'TEXT',
        text: 'New live message after change',
        runs: [{ text: 'New live message after change' }],
        author: { id: 'UCbob', name: 'Bob', handle: '@bob' },
      }],
    })
  })
  await expect(overlay.locator('[data-overlay-item="duration-new-15s"]')).toHaveAttribute('data-overlay-duration-ms', '15000')

  const reloaded = await mountHarness(page)
  const reloadedChat = reloaded.getByRole('region', { name: 'Live chat' })
  await reloadedChat.getByRole('button', { name: 'Customize over-screen messages', exact: true }).click()
  const reloadedPanel = reloadedChat.getByRole('dialog', { name: 'Over-screen chat messages' })
  await expect(reloadedPanel.getByRole('group', { name: 'Message display time', exact: true }).getByRole('button', { name: 'Manual', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(reloadedPanel.getByLabel('Display duration', { exact: true })).toHaveValue('15')
})

test('hides viewer-to-viewer mentions while keeping broadcaster mentions and leaving slow-mode slots unconsumed', async ({ page }) => {
  const harness = await mountHarness(page, { enabled: true, slowModeMs: 3000 })
  const chat = harness.getByRole('region', { name: 'Live chat' })
  await chat.getByRole('button', { name: 'Customize over-screen messages', exact: true }).click()
  const panel = chat.getByRole('dialog', { name: 'Over-screen chat messages' })
  const hideMentions = panel.getByLabel('Hide messages mentioning other viewers', { exact: true })

  // Preview sample with viewer mention hides and reappears live with toggle.
  await panel.getByRole('button', { name: 'Preview messages', exact: true }).click()
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay.locator('[data-overlay-item="preview-mention"]')).toHaveCount(1)
  await hideMentions.check()
  await expect(overlay.locator('[data-overlay-item="preview-mention"]')).toHaveCount(0)
  await panel.getByRole('button', { name: 'Stop preview', exact: true }).click()
  await page.keyboard.press('Escape')

  // Viewer-only mention is filtered without consuming slowModeMs; broadcaster mention in the next push appears immediately.
  await page.evaluate(() => {
    window.__liveChatHarness?.pushPage({
      items: [
        {
          id: 'mention-viewer-only',
          kind: 'TEXT',
          text: '@alice nice shortcut',
          runs: [{ text: '@alice nice shortcut' }],
          author: { id: 'UCbob', name: 'Bob', handle: '@bob' },
        },
      ],
    })
  })
  await expect(chat.locator('.log')).toContainText('@alice nice shortcut')
  await expect(overlay.locator('[data-overlay-item="mention-viewer-only"]')).toHaveCount(0)

  await page.evaluate(() => {
    window.__liveChatHarness?.pushPage({
      items: [
        {
          id: 'mention-broadcaster',
          kind: 'TEXT',
          text: '@streamer clutch save!',
          runs: [{ text: '@streamer clutch save!' }],
          author: { id: 'UCcarol', name: 'Carol', handle: '@carol' },
        },
        {
          id: 'mention-blocked-by-slow',
          kind: 'TEXT',
          text: 'this hits slow mode after broadcaster mention',
          runs: [{ text: 'this hits slow mode after broadcaster mention' }],
          author: { id: 'UCdan', name: 'Dan', handle: '@dan' },
        },
      ],
    })
  })
  await expect(overlay.locator('[data-overlay-item="mention-broadcaster"]')).toContainText('@streamer clutch save!')
  await expect(overlay.locator('[data-overlay-item="mention-blocked-by-slow"]')).toHaveCount(0)

  // Mixed viewer + broadcaster mention still appears once slow-mode expires or on fresh harness.
  const harness2 = await mountHarness(page, { enabled: true, hideViewerMentions: true, slowModeMs: 0 })
  await page.evaluate(() => {
    window.__liveChatHarness?.pushPage({
      items: [
        {
          id: 'mention-mixed',
          kind: 'TEXT',
          text: '@alice @streamer look at that',
          runs: [{ text: '@alice @streamer look at that' }],
          author: { id: 'UCerin', name: 'Erin', handle: '@erin' },
        },
        {
          id: 'email-not-mention',
          kind: 'TEXT',
          text: 'email contact@example.com for details',
          runs: [{ text: 'email contact@example.com for details' }],
          author: { id: 'UCfrank', name: 'Frank', handle: '@frank' },
        },
      ],
    })
  })
  const overlay2 = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay2.locator('[data-overlay-item="mention-mixed"]')).toBeVisible()
  await expect(overlay2.locator('[data-overlay-item="email-not-mention"]')).toBeVisible()
  expect(harness2).toBeTruthy()
})

test('filters long messages by max word count without counting emoji-only or consuming intervals, and persists No limit', async ({ page }) => {
  const harness = await mountHarness(page, { enabled: true, slowModeMs: 3000 })
  const chat = harness.getByRole('region', { name: 'Live chat' })
  await chat.getByRole('button', { name: 'Customize over-screen messages', exact: true }).click()
  const panel = chat.getByRole('dialog', { name: 'Over-screen chat messages' })

  const maxWordsInput = panel.getByLabel('Hide messages longer than', { exact: true })
  await expect(maxWordsInput).toHaveAttribute('placeholder', 'No limit')
  await maxWordsInput.fill('3')
  await maxWordsInput.blur()
  await expect(maxWordsInput).toHaveValue('3')
  await page.keyboard.press('Escape')

  await page.evaluate(() => {
    window.__liveChatHarness?.pushPage({
      items: [
        {
          id: 'words-too-long',
          kind: 'TEXT',
          text: 'one two three four five',
          runs: [{ text: 'one two three four five' }],
          author: { id: 'UCalice', name: 'Alice', handle: '@alice' },
        },
        {
          id: 'words-cjk-long',
          kind: 'TEXT',
          text: '今日は本当に楽しい配信ですねすごい',
          runs: [{ text: '今日は本当に楽しい配信ですねすごい' }],
          author: { id: 'UCken', name: 'Ken', handle: '@ken' },
        },
      ],
    })
  })
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await expect(chat.locator('.log')).toContainText('one two three four five')
  await expect(overlay.locator('[data-overlay-item="words-too-long"]')).toHaveCount(0)
  await expect(overlay.locator('[data-overlay-item="words-cjk-long"]')).toHaveCount(0)

  // Three words with a long URL + mention passes immediately because earlier filtered messages did not consume slow mode.
  await page.evaluate(() => {
    window.__liveChatHarness?.pushPage({
      items: [
        {
          id: 'words-url-three',
          kind: 'TEXT',
          text: 'see https://example.com/a/b/c?x=1&y=2 @friend',
          runs: [
            { text: 'see ' },
            { text: 'https://example.com/a/b/c?x=1&y=2', url: 'https://example.com/a/b/c?x=1&y=2' },
            { text: ' @friend' },
          ],
          author: { id: 'UCbob', name: 'Bob', handle: '@bob' },
        },
      ],
    })
  })
  await expect(overlay.locator('[data-overlay-item="words-url-three"]')).toBeVisible()

  // Emoji-only message stays eligible even with tight maxWords = 1 and clearing restores No limit across reload.
  const harness2 = await mountHarness(page, { enabled: true, maxWords: 1, slowModeMs: 0 })
  await page.evaluate(() => {
    window.__liveChatHarness?.pushPage({
      items: [
        {
          id: 'words-emoji-zero',
          kind: 'TEXT',
          text: '🎉🔥👏',
          runs: [{ text: '🎉🔥👏' }],
          author: { id: 'UCcat', name: 'Cat', handle: '@cat' },
        },
      ],
    })
  })
  await expect(page.locator('[data-over-screen-overlay="true"] [data-overlay-item="words-emoji-zero"]')).toBeVisible()

  const chat2 = harness2.getByRole('region', { name: 'Live chat' })
  await chat2.getByRole('button', { name: 'Customize over-screen messages', exact: true }).click()
  const panel2 = chat2.getByRole('dialog', { name: 'Over-screen chat messages' })
  const maxWordsInput2 = panel2.getByLabel('Hide messages longer than', { exact: true })
  await maxWordsInput2.fill('')
  await maxWordsInput2.blur()
  await expect(maxWordsInput2).toHaveValue('')
  await expect.poll(() =>
    page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}'), OVERLAY_STORAGE_KEY),
  ).toMatchObject({ maxWords: null })

  const reloaded = await mountHarness(page)
  const reloadedChat = reloaded.getByRole('region', { name: 'Live chat' })
  await reloadedChat.getByRole('button', { name: 'Customize over-screen messages', exact: true }).click()
  await expect(reloadedChat.getByRole('dialog', { name: 'Over-screen chat messages' }).getByLabel('Hide messages longer than', { exact: true })).toHaveValue('')
})

test('counts a mention of a chat author with no handle as one word, by the names the chat knows', async ({ page }) => {
  await mountHarness(page, { enabled: true, slowModeMs: 0, maxWords: 2, displayTimeMode: 'manual', displayTimeSec: 15 })
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await page.evaluate(() => {
    window.__liveChatHarness?.pushPage({
      items: [{ id: 'no-handle-author', kind: 'TEXT', text: 'hi', runs: [{ text: 'hi' }], author: { id: 'UCdisplay', name: 'Display Name' } }],
    })
    window.__liveChatHarness?.pushPage({
      items: [{
        id: 'spaced-mention',
        kind: 'TEXT',
        text: '@Display Name thanks',
        runs: [{ text: '@Display Name thanks' }],
        author: { id: 'UCfan', name: 'Fan', handle: '@fan' },
      }],
    })
  })
  await expect(overlay.locator('[data-overlay-item="no-handle-author"]')).toBeVisible()
  await expect(overlay.locator('[data-overlay-item="spaced-mention"]'), 'the mention counted as two words').toBeVisible()
})

test('keeps judging a shown message by the names the chat knew when it appeared', async ({ page }) => {
  const harness = await mountHarness(page, { enabled: true, slowModeMs: 0, hideViewerMentions: true, displayTimeMode: 'manual', displayTimeSec: 15 })
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  // With no author called Streamer Fan yet, this reads as a mention of the broadcaster, Streamer, and is shown.
  await pushMessages(page, [{ id: 'snapshot-mention', text: '@Streamer Fan hi' }])
  const shown = overlay.locator('[data-overlay-item="snapshot-mention"]')
  await expect(shown).toBeVisible()

  // Then a viewer with that name speaks, and a filter change judges the messages on screen again.
  await page.evaluate(() => window.__liveChatHarness?.pushPage({
    items: [{ id: 'streamer-fan', kind: 'TEXT', text: 'hello', runs: [{ text: 'hello' }], author: { id: 'UCsf', name: 'Streamer Fan' } }],
  }))
  await expect(overlay.locator('[data-overlay-item="streamer-fan"]')).toBeVisible()
  // A bot reply on screen (with no mention, which the mention filter would hide) proves the filter change judged
  // the messages again before the last check.
  await page.evaluate(() => window.__liveChatHarness?.pushPage({
    items: [{
      id: 'bot-uptime',
      kind: 'TEXT',
      isModerator: true,
      text: '!uptime -> 1h 2m',
      runs: [{ text: '!uptime -> 1h 2m' }],
      author: { id: 'UCnightbot', name: 'Nightbot', handle: '@nightbot' },
    }],
  }))
  const botReply = overlay.locator('[data-overlay-item="bot-uptime"]')
  await expect(botReply).toBeVisible()
  const chat = harness.getByRole('region', { name: 'Live chat' })
  await chat.getByRole('button', { name: 'Customize over-screen messages', exact: true }).click()
  await chat.getByRole('dialog', { name: 'Over-screen chat messages' }).getByLabel('Hide bot command replies', { exact: true }).check()
  await expect(botReply).toHaveCount(0)
  await expect(shown, 'a message on screen was judged again with names learned later').toBeVisible()
})

test('hides bot command replies while keeping ordinary chat, human moderators, and non-command announcements', async ({ page }) => {
  const harness = await mountHarness(page, { enabled: true, slowModeMs: 0 })
  const chat = harness.getByRole('region', { name: 'Live chat' })
  await chat.getByRole('button', { name: 'Customize over-screen messages', exact: true }).click()
  const panel = chat.getByRole('dialog', { name: 'Over-screen chat messages' })

  const hideBotToggle = panel.getByLabel('Hide bot command replies', { exact: true })
  await panel.getByRole('button', { name: 'Preview messages', exact: true }).click()
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay.locator('[data-overlay-item="preview-bot"]')).toHaveCount(1)

  await hideBotToggle.check()
  await expect(overlay.locator('[data-overlay-item="preview-bot"]')).toHaveCount(0)
  await expect(overlay.locator('[data-overlay-item="preview-short"]')).toHaveCount(1)
  await hideBotToggle.uncheck()
  await expect(overlay.locator('[data-overlay-item="preview-bot"]')).toHaveCount(1)
  await hideBotToggle.check()
  await panel.getByRole('button', { name: 'Stop preview', exact: true }).click()
  await page.keyboard.press('Escape')

  // With no interval, only the filter can keep the reply that follows a viewer's !command off the overlay.
  await page.evaluate(() => {
    window.__liveChatHarness?.pushPage({
      items: [
        {
          id: 'cmd-trigger',
          kind: 'TEXT',
          text: '!uptime',
          runs: [{ text: '!uptime' }],
          author: { id: 'UCviewer', name: 'Viewer', handle: '@viewer' },
        },
        {
          id: 'bot-reply',
          kind: 'TEXT',
          isModerator: true,
          text: 'The channel has been live for 2 hours!',
          runs: [{ text: 'The channel has been live for 2 hours!' }],
          author: { id: 'UCnightbot', name: 'Nightbot', handle: '@nightbot' },
        },
      ],
    })
  })
  await expect(chat.locator('.log')).toContainText('The channel has been live for 2 hours!')
  await expect(overlay.locator('[data-overlay-item="cmd-trigger"]')).toHaveCount(1)
  await expect(overlay.locator('[data-overlay-item="bot-reply"]')).toHaveCount(0)

  // A skipped reply does not use up the interval: the human moderator right after it appears at once.
  const harness2 = await mountHarness(page, { enabled: true, hideBotReplies: true, slowModeMs: 3000 })
  await page.evaluate(() => {
    window.__liveChatHarness?.pushPage({
      items: [
        {
          id: 'bot-structured-reply',
          kind: 'TEXT',
          isModerator: true,
          text: '@viewer -> Stream Title: Gaming',
          runs: [{ text: '@viewer -> Stream Title: Gaming' }],
          author: { id: 'UCnightbot', name: 'Nightbot', handle: '@nightbot' },
        },
        {
          id: 'human-mod-note',
          kind: 'TEXT',
          isModerator: true,
          text: 'Score: 3 - 1 right now!',
          runs: [{ text: 'Score: 3 - 1 right now!' }],
          author: { id: 'UCmodsarah', name: 'ModSarah', handle: '@modsarah' },
        },
      ],
    })
  })
  const overlay2 = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay2.locator('[data-overlay-item="bot-structured-reply"]')).toHaveCount(0)
  await expect(overlay2.locator('[data-overlay-item="human-mod-note"]')).toContainText('Score: 3 - 1 right now!')

  // Non-command announcement from a bot account stays visible when no command was triggered.
  const harness3 = await mountHarness(page, { enabled: true, hideBotReplies: true, slowModeMs: 0 })
  await page.evaluate(() => {
    window.__liveChatHarness?.pushPage({
      items: [
        {
          id: 'bot-announcement',
          kind: 'TEXT',
          isModerator: true,
          text: 'Reminder: please keep chat welcoming for everyone.',
          runs: [{ text: 'Reminder: please keep chat welcoming for everyone.' }],
          author: { id: 'UCnightbot', name: 'Nightbot', handle: '@nightbot' },
        },
        {
          id: 'bot-timer',
          kind: 'TEXT',
          isModerator: true,
          text: 'Join our Discord: https://discord.gg/example',
          runs: [{ text: 'Join our Discord: https://discord.gg/example' }],
          author: { id: 'UCnightbot', name: 'Nightbot', handle: '@nightbot' },
        },
        {
          id: 'ordinary-title-word',
          kind: 'TEXT',
          text: 'Title: amazing comeback!',
          runs: [{ text: 'Title: amazing comeback!' }],
          author: { id: 'UCrobotfan', name: 'RobotFan', handle: '@robotfan' },
        },
      ],
    })
  })
  const overlay3 = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay3.locator('[data-overlay-item="bot-announcement"]')).toBeVisible()
  await expect(overlay3.locator('[data-overlay-item="bot-timer"]')).toBeVisible()
  await expect(overlay3.locator('[data-overlay-item="ordinary-title-word"]')).toBeVisible()
  expect(harness3).toBeTruthy()

  // Turning the filter on removes a reply already on screen, judged with the command that came before it.
  const harness4 = await mountHarness(page, { enabled: true, slowModeMs: 0, displayTimeMode: 'manual', displayTimeSec: 15 })
  await page.evaluate(() => {
    window.__liveChatHarness?.pushPage({
      items: [
        { id: 'title-cmd', kind: 'TEXT', text: '!title', runs: [{ text: '!title' }], author: { id: 'UCviewer', name: 'Viewer', handle: '@viewer' } },
        {
          id: 'title-reply',
          kind: 'TEXT',
          isModerator: true,
          text: 'Stream Title: Gaming',
          runs: [{ text: 'Stream Title: Gaming' }],
          author: { id: 'UCnightbot', name: 'Nightbot', handle: '@nightbot' },
        },
      ],
    })
  })
  const overlay4 = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay4.locator('[data-overlay-item="title-reply"]')).toHaveCount(1)
  const chat4 = harness4.getByRole('region', { name: 'Live chat' })
  await chat4.getByRole('button', { name: 'Customize over-screen messages', exact: true }).click()
  await chat4.getByRole('dialog', { name: 'Over-screen chat messages' }).getByLabel('Hide bot command replies', { exact: true }).check()
  await expect(overlay4.locator('[data-overlay-item="title-reply"]')).toHaveCount(0)
  await expect(overlay4.locator('[data-overlay-item="title-cmd"]')).toHaveCount(1)
})

test('positions overlay messages across top/bottom and left/center/right, avoids subtitles on bottom, and clamps on narrow viewports', async ({ page }) => {
  const harness = await mountHarness(page, undefined, { withPlayerStage: true, withCaptionCue: true })
  const stage = page.locator('[data-player-surface]')
  const caption = page.locator('[data-caption-window]')
  await expect(stage).toBeVisible()
  await expect(caption).toBeVisible()

  const chat = harness.getByRole('region', { name: 'Live chat' })
  await chat.getByRole('button', { name: 'Customize over-screen messages', exact: true }).click()
  const panel = chat.getByRole('dialog', { name: 'Over-screen chat messages' })
  await pickMenuOption(page, panel, 'Text animation', 'Off')
  await pickMenuOption(page, panel, 'ALL CAPS', 'Off')
  await pickMenuOption(page, panel, 'Questions', 'Off')
  await pickMenuOption(page, panel, 'Exclamations', 'Off')
  await pickMenuOption(page, panel, 'Emoji-only animation', 'Off')
  await panel.getByRole('button', { name: 'Preview messages', exact: true }).click()

  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay).toHaveAttribute('data-overlay-anchored', 'true')
  const sampleItem = overlay.locator('[data-overlay-item="preview-short"]')
  await expect(sampleItem).toBeVisible()
  await expect(sampleItem).toHaveAttribute('data-overlay-animation', 'none')

  const verticalGroup = panel.getByRole('group', { name: 'Vertical position', exact: true })
  const horizontalGroup = panel.getByRole('group', { name: 'Horizontal alignment', exact: true })
  const subtitleToggle = panel.getByLabel('Keep clear of subtitles', { exact: true })
  await expect(subtitleToggle).toBeChecked()

  // Compare Top Left, Top Center, Top Right horizontal boxes inside the player stage.
  await verticalGroup.getByRole('button', { name: 'Top', exact: true }).click()
  await horizontalGroup.getByRole('button', { name: 'Left', exact: true }).click()
  await expect(overlay).toHaveAttribute('data-vertical-position', 'top')
  await expect(overlay).toHaveAttribute('data-horizontal-align', 'left')
  const stageBox = await stage.boundingBox()
  expect(stageBox).not.toBeNull()
  const topLeftBox = await sampleItem.boundingBox()
  expect(topLeftBox).not.toBeNull()

  // The preview samples never cover each other: the ones the zone has no room for wait hidden.
  await expect(sampleItem).toBeVisible()
  expectNoOverlap(await visibleOverlayRects(overlay))

  // Toggling Keep clear of subtitles has no effect on Top placement.
  await subtitleToggle.uncheck()
  const topNoClearBox = await sampleItem.boundingBox()
  expect(Math.abs((topNoClearBox?.y ?? 0) - (topLeftBox?.y ?? 0))).toBeLessThanOrEqual(1)
  await subtitleToggle.check()

  await horizontalGroup.getByRole('button', { name: 'Center', exact: true }).click()
  const topCenterBox = await sampleItem.boundingBox()
  await horizontalGroup.getByRole('button', { name: 'Right', exact: true }).click()
  const topRightBox = await sampleItem.boundingBox()

  expect(topLeftBox!.x).toBeGreaterThanOrEqual(stageBox!.x - 1)
  expect(topRightBox!.x + topRightBox!.width).toBeLessThanOrEqual(stageBox!.x + stageBox!.width + 1)
  expect(topLeftBox!.x).toBeLessThan(topCenterBox!.x)
  expect(topCenterBox!.x).toBeLessThan(topRightBox!.x)

  // Switch to Bottom with subtitle avoidance enabled: bottom items remain above caption window.
  await verticalGroup.getByRole('button', { name: 'Bottom', exact: true }).click()
  await expect(overlay).toHaveAttribute('data-vertical-position', 'bottom')
  const captionBox = await caption.boundingBox()
  expect(captionBox).not.toBeNull()
  const clearedItemBoxes = await overlay.locator('[data-overlay-item]').evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom }
    }),
  )
  const highestClearedBottom = Math.max(...clearedItemBoxes.map((b) => b.bottom))
  expect(highestClearedBottom).toBeLessThanOrEqual(captionBox!.y + 1)

  // Unchecking Keep clear of subtitles lowers bottom-most items toward the lower edge.
  await subtitleToggle.uncheck()
  const unclearedItemBoxes = await overlay.locator('[data-overlay-item]').evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom }
    }),
  )
  const lowestUnclearBottom = Math.max(...unclearedItemBoxes.map((b) => b.bottom))
  expect(lowestUnclearBottom).toBeGreaterThan(highestClearedBottom)

  // Narrow viewport (390px and 320px) keeps panel overflow-free and items clamped inside stage bounds.
  await subtitleToggle.check()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await stage.scrollIntoViewIfNeeded()
    await expect(stage).toBeVisible()
    await expect(overlay).toHaveAttribute('data-overlay-anchored', 'true')
    const narrowStage = await stage.boundingBox()
    const longItem = overlay.locator('[data-overlay-item="preview-long"]')
    expect(narrowStage).not.toBeNull()
    await expect(async () => {
      const longBox = await longItem.boundingBox()
      expect(longBox).not.toBeNull()
      expect(longBox!.x).toBeGreaterThanOrEqual(narrowStage!.x - 1)
      expect(longBox!.x + longBox!.width).toBeLessThanOrEqual(narrowStage!.x + narrowStage!.width + 1)
    }).toPass()

    const panelMetrics = await panel.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }))
    expect(panelMetrics.scrollWidth).toBeLessThanOrEqual(panelMetrics.clientWidth + 2)
  }

  // Pushing 25 live messages with Left alignment keeps every message shown aligned left rather than drifting right.
  await page.setViewportSize({ width: 1280, height: 800 })
  await stage.scrollIntoViewIfNeeded()
  await panel.getByRole('button', { name: 'Stop preview', exact: true }).click()
  await verticalGroup.getByRole('button', { name: 'Top', exact: true }).click()
  await horizontalGroup.getByRole('button', { name: 'Left', exact: true }).click()
  await panel.getByLabel('Enable over-screen messages', { exact: true }).check()
  const slowSlider = panel.getByLabel('Minimum time between messages', { exact: true })
  await slowSlider.fill('0')
  await slowSlider.dispatchEvent('input')
  await page.keyboard.press('Escape')

  await page.evaluate(() => {
    for (let i = 1; i <= 25; i += 1) {
      window.__liveChatHarness?.pushPage({
        items: [{
          id: `high-lane-msg-${i}`,
          kind: 'TEXT',
          text: `Msg ${i}`,
          runs: [{ text: `Msg ${i}` }],
          author: { id: `UC-${i}`, name: `User ${i}`, handle: `@user${i}` },
        }],
      })
    }
  })

  // The zone holds only a few of them, so the rest are skipped; let the last event and its layout pass settle.
  await expect(chat.locator('.log')).toContainText('Msg 25')
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0)))))
  const desktopStageBox = await stage.boundingBox()
  expect(desktopStageBox).not.toBeNull()
  const shownLefts = await overlay.locator('[data-overlay-item]').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().left))
  expect(shownLefts.length).toBeGreaterThan(0)
  for (const left of shownLefts) expect(left).toBeLessThan(desktopStageBox!.x + desktopStageBox!.width / 2)
  expectNoOverlap(await visibleOverlayRects(overlay))
})

test('keeps long messages whole on a wide player, and keeps alignment and a still fade under reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  // Manual display time keeps the live messages up for every step, whatever the run's speed.
  const harness = await mountHarness(page, { displayTimeMode: 'manual', displayTimeSec: 15 }, { withPlayerStage: true, wideStage: true })
  const stage = page.locator('[data-player-surface]')
  await expect(stage).toBeVisible()
  const stageBox = await stage.boundingBox()
  expect(stageBox!.width, 'the stage is wider than the 600px narrow-player rule').toBeGreaterThan(700)

  const chat = harness.getByRole('region', { name: 'Live chat' })
  await chat.getByRole('button', { name: 'Customize over-screen messages', exact: true }).click()
  const panel = chat.getByRole('dialog', { name: 'Over-screen chat messages' })
  await panel.getByLabel('Style by message type', { exact: true }).uncheck()
  await panel.getByRole('button', { name: 'Preview messages', exact: true }).click()
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay).toHaveAttribute('data-overlay-anchored', 'true')
  const longItem = overlay.locator('[data-overlay-item="preview-long"]')
  const isClipped = () => longItem.evaluate((el) => el.scrollWidth > el.clientWidth + 1)

  // Scroll across, the default, shows the whole message on one line as it crosses the player.
  await expect(longItem).toHaveAttribute('data-overlay-animation', 'scroll')
  expect(await isClipped(), 'a scrolling long message is cut off').toBe(false)

  // A message that stays in place wraps inside the player instead of being cut off.
  await pickMenuOption(page, panel, 'Text animation', 'Pop in')
  await expect(longItem).toHaveAttribute('data-overlay-animation', 'pop')
  expect(await isClipped(), 'a long Pop in message is cut off').toBe(false)
  expectNoOverlap(await visibleOverlayRects(overlay))
  await expect(async () => {
    const box = await longItem.boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(stageBox!.x - 1)
    expect(box!.x + box!.width).toBeLessThanOrEqual(stageBox!.x + stageBox!.width + 1)
  }).toPass()
  // Layout heights ignore the Pop in scale, so a single line can never pass for a wrapped one.
  const shortHeight = await overlay.locator('[data-overlay-item="preview-short"]').evaluate((el) => (el as HTMLElement).offsetHeight)
  const longHeight = await longItem.evaluate((el) => (el as HTMLElement).offsetHeight)
  expect(longHeight, 'the long message wraps onto more lines').toBeGreaterThan(shortHeight * 1.5)

  // Under reduced motion a scrolling message fades in place and follows the chosen alignment.
  await pickMenuOption(page, panel, 'Text animation', 'Scroll across')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const shortItem = overlay.locator('[data-overlay-item="preview-short"]')
  await expect(shortItem).toHaveAttribute('data-overlay-animation', 'scroll')
  await expect(shortItem).toHaveClass(/\banim-fade\b/)
  const alignGroup = panel.getByRole('group', { name: 'Horizontal alignment', exact: true })
  await alignGroup.getByRole('button', { name: 'Right', exact: true }).click()
  await expect(async () => {
    const box = await shortItem.boundingBox()
    expect(box!.x).toBeGreaterThan(stageBox!.x + stageBox!.width / 2)
    expect(box!.x + box!.width).toBeGreaterThan(stageBox!.x + stageBox!.width - 60)
  }).toPass()
  await alignGroup.getByRole('button', { name: 'Left', exact: true }).click()
  await expect(async () => {
    const box = await shortItem.boundingBox()
    expect(box!.x).toBeLessThan(stageBox!.x + 60)
    expect(box!.x + box!.width).toBeLessThan(stageBox!.x + stageBox!.width / 2)
  }).toPass()

  // A wrapped live message never covers the message in the lane after it while both lanes fit the zone.
  await panel.getByRole('button', { name: 'Stop preview', exact: true }).click()
  await panel.getByLabel('Enable over-screen messages', { exact: true }).check()
  // The overlay covers only the visible part of the player, and the settings panel below it scrolled it up.
  await stage.evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await expect.poll(() => overlay.evaluate((el) => (el as HTMLElement).clientHeight)).toBeGreaterThan(500)
  await page.evaluate(() => {
    const longText = 'does anyone know if the next stream covers the final boss fight'
    window.__liveChatHarness?.pushPage({
      items: [
        { id: 'wrapped-live', kind: 'TEXT', text: longText, runs: [{ text: longText }], author: { id: 'UCwrap', name: 'Asker', handle: '@asker' } },
        { id: 'next-live', kind: 'TEXT', text: 'gg', runs: [{ text: 'gg' }], author: { id: 'UCnext', name: 'Fan', handle: '@fan' } },
      ],
    })
  })
  const rectOf = (id: string) => overlay.locator(`[data-overlay-item="${id}"]`).evaluate((el) => {
    const node = el as HTMLElement
    return { left: node.offsetLeft, top: node.offsetTop, right: node.offsetLeft + node.offsetWidth, bottom: node.offsetTop + node.offsetHeight }
  })
  await expect(async () => {
    const wrapped = await rectOf('wrapped-live')
    const next = await rectOf('next-live')
    expect(wrapped.bottom - wrapped.top, 'the live message wraps').toBeGreaterThan(shortHeight * 1.5)
    const overlaps = wrapped.left < next.right && next.left < wrapped.right && wrapped.top < next.bottom && next.top < wrapped.bottom
    expect(overlaps, 'the wrapped message covers the next lane').toBe(false)
  }).toPass()

  // A message taller than what is left of the zone finds no spot, so it is skipped instead of covering the others,
  // which keep their place, also when the message above them is removed.
  const nextBefore = await rectOf('next-live')
  await page.evaluate(() => {
    const tallText = 'quick question for chat: is the speedrun category for this game any percent or one hundred percent these days '.repeat(4)
    window.__liveChatHarness?.pushPage({
      items: [{ id: 'tall-live', kind: 'TEXT', text: tallText, runs: [{ text: tallText }], author: { id: 'UCtall', name: 'Runner', handle: '@runner' } }],
    })
    window.__liveChatHarness?.pushPage({
      items: [{ id: 'after-tall', kind: 'TEXT', text: 'ok', runs: [{ text: 'ok' }], author: { id: 'UCok', name: 'Viewer', handle: '@viewer' } }],
      removedIds: ['wrapped-live'],
    })
  })
  await expect(overlay.locator('[data-overlay-item="after-tall"]')).toBeVisible()
  await expect(overlay.locator('[data-overlay-item="wrapped-live"]')).toHaveCount(0)
  await expect(overlay.locator('[data-overlay-item="tall-live"]')).toHaveCount(0)
  expect(await rectOf('next-live'), 'a message on screen moved').toEqual(nextBefore)

  // A long emoji-only row wraps inside its box instead of spilling past it (the messages before it make room).
  await page.evaluate(() => {
    const emojiRow = '🔥'.repeat(40)
    window.__liveChatHarness?.pushPage({
      items: [{ id: 'emoji-row', kind: 'TEXT', text: emojiRow, runs: [{ text: emojiRow }], author: { id: 'UCemoji', name: 'Hype', handle: '@hype' } }],
      removedIds: ['next-live', 'after-tall'],
    })
  })
  const emojiRow = overlay.locator('[data-overlay-item="emoji-row"]')
  await expect(emojiRow).toHaveAttribute('data-overlay-kind', 'emoji-only')
  expect(await emojiRow.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'the emoji row spills past its box').toBe(true)

  // A live message under reduced motion only fades: its keyframes change opacity and never move it.
  await page.evaluate(() => {
    window.__liveChatHarness?.pushPage({
      removedIds: ['emoji-row'],
      items: [
        {
          id: 'still-live',
          kind: 'TEXT',
          text: 'hello from chat',
          runs: [{ text: 'hello from chat' }],
          author: { id: 'UCstill', name: 'Viewer', handle: '@viewer' },
        },
      ],
    })
  })
  const liveItem = overlay.locator('[data-overlay-item="still-live"]')
  await expect(liveItem).toBeAttached()
  const keyframes = await liveItem.evaluate((el) => {
    const name = getComputedStyle(el).animationName
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList
      try {
        rules = sheet.cssRules
      } catch {
        continue
      }
      for (const rule of Array.from(rules)) {
        if (rule instanceof CSSKeyframesRule && rule.name === name) return rule.cssText
      }
    }
    return `missing keyframes ${name}`
  })
  expect(keyframes).not.toContain('missing keyframes')
  expect(keyframes).toContain('opacity')
  expect(keyframes).not.toContain('transform')
})

test('keeps each message for its whole display time and never over another in a busy chat', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mountHarness(page, BUSY_SETTINGS, { withPlayerStage: true, wideStage: true })
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay).toHaveAttribute('data-overlay-anchored', 'true')

  // Seventeen short messages, all of which fit the zone: the first stays for its whole display time.
  await pushMessages(page, Array.from({ length: 17 }, (_, index) => ({ id: `busy-${index + 1}`, text: `m${index + 1}` })))
  await expect(overlay.locator('[data-overlay-item="busy-17"]')).toBeVisible()
  await expect(overlay.locator('[data-overlay-item="busy-1"]')).toBeVisible()

  // Past what the zone holds, newcomers are skipped, and moderation still removes a message on screen.
  const longText = 'so many messages are coming in at once right now that the zone cannot hold them all '.repeat(4)
  await pushMessages(page, [
    ...Array.from({ length: 10 }, (_, index) => ({ id: `busy-long-${index + 1}`, text: longText })),
    ...Array.from({ length: 10 }, (_, index) => ({ id: `busy-more-${index + 1}`, text: `more ${index + 1}` })),
  ])
  await page.evaluate(() => window.__liveChatHarness?.pushPage({
    items: [{ id: 'busy-sentinel', kind: 'TEXT', text: 'ok', runs: [{ text: 'ok' }], author: { id: 'UC-sentinel', name: 'Sentinel', handle: '@sentinel' } }],
    removedIds: ['busy-2'],
  }))
  await expect(overlay.locator('[data-overlay-item="busy-sentinel"]')).toBeVisible()
  const hidden = await overlay.locator('[data-overlay-item]').evaluateAll((els) =>
    els.filter((el) => getComputedStyle(el).visibility === 'hidden').map((el) => el.getAttribute('data-overlay-item')))
  expect(hidden, 'a skipped newcomer is left on the page').toEqual([])
  expectNoOverlap(await visibleOverlayRects(overlay))
  await expect(overlay.locator('[data-overlay-item="busy-1"]')).toBeVisible()
  await expect(overlay.locator('[data-overlay-item="busy-2"]')).toHaveCount(0)
})

test('a message skipped for room does not take the interval slot', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mountHarness(page, {
    ...BUSY_SETTINGS,
    slowModeMs: 500,
    fontSizePx: 28,
    showAvatar: true,
    showAuthor: true,
  }, { withPlayerStage: true, wideStage: true })
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay).toHaveAttribute('data-overlay-anchored', 'true')

  const fillText = 'this one message is long enough to fill the whole top zone of the player on its own, '.repeat(7)
  await pushMessages(page, [{ id: 'fills-zone', text: fillText }])
  await expect(overlay.locator('[data-overlay-item="fills-zone"]')).toBeVisible()
  // Only a lower bound: the next message must be past the interval after the first one.
  await page.waitForTimeout(600)

  await pushMessages(page, [{ id: 'no-room', text: 'no room' }])
  await page.evaluate(() => window.__liveChatHarness?.pushPage({
    items: [{ id: 'after-room', kind: 'TEXT', text: 'room again', runs: [{ text: 'room again' }], author: { id: 'UC-after', name: 'After', handle: '@after' } }],
    removedIds: ['fills-zone'],
  }))
  await expect(overlay.locator('[data-overlay-item="after-room"]')).toBeVisible()
  await expect(overlay.locator('[data-overlay-item="no-room"]')).toHaveCount(0)
})

test('what no longer fits a smaller player waits hidden and comes back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mountHarness(page, BUSY_SETTINGS, { withPlayerStage: true, wideStage: true })
  const stage = page.locator('[data-player-surface]')
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay).toHaveAttribute('data-overlay-anchored', 'true')
  const items = overlay.locator('[data-overlay-item]')

  await pushMessages(page, Array.from({ length: 15 }, (_, index) => ({ id: `fit-${index + 1}`, text: `m${index + 1}` })))
  await expect.poll(async () => (await visibleOverlayRects(overlay)).length).toBe(15)

  await page.setViewportSize({ width: 390, height: 844 })
  await stage.scrollIntoViewIfNeeded()
  await expect.poll(async () => (await visibleOverlayRects(overlay)).length).toBeLessThan(15)
  await expect(items).toHaveCount(15)
  expectNoOverlap(await visibleOverlayRects(overlay))

  await page.setViewportSize({ width: 1280, height: 900 })
  await expect.poll(async () => (await visibleOverlayRects(overlay)).length).toBe(15)
  expectNoOverlap(await visibleOverlayRects(overlay))
})

test('renders at most 40 newcomers from one busy poll', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mountHarness(page, BUSY_SETTINGS, { withPlayerStage: true, wideStage: true })
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay).toHaveAttribute('data-overlay-anchored', 'true')
  // Counts every message node the overlay ever adds, including newcomers dropped for room before paint.
  await overlay.evaluate((el) => {
    const counter = window as unknown as { overlayItemsAdded: number }
    counter.overlayItemsAdded = 0
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof HTMLElement && node.hasAttribute('data-overlay-item')) counter.overlayItemsAdded += 1
        }
      }
    }).observe(el, { childList: true })
  })
  await page.evaluate(() => window.__liveChatHarness?.pushPage({
    items: Array.from({ length: 45 }, (_, index) => ({
      id: `poll-${index}`,
      kind: 'TEXT',
      text: `p${index}`,
      runs: [{ text: `p${index}` }],
      author: { id: `UC-poll-${index}`, name: `poll${index}`, handle: `@poll${index}` },
    })),
  }))
  await expect(overlay.locator('[data-overlay-item="poll-0"]')).toBeVisible()
  const added = await page.evaluate(() => (window as unknown as { overlayItemsAdded: number }).overlayItemsAdded)
  expect(added).toBeGreaterThan(0)
  expect(added, 'more newcomers rendered than the bound').toBeLessThanOrEqual(40)
})

test('skips a live message that finds the preview samples on every spot, and does not show it once the preview stops', async ({ page }) => {
  const harness = await mountHarness(page, { enabled: true, slowModeMs: 0, displayTimeMode: 'manual', displayTimeSec: 15 }, { withPlayerStage: true })
  const chat = harness.getByRole('region', { name: 'Live chat' })
  await chat.getByRole('button', { name: 'Customize over-screen messages', exact: true }).click()
  const panel = chat.getByRole('dialog', { name: 'Over-screen chat messages' })
  await panel.getByRole('button', { name: 'Preview messages', exact: true }).click()
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  // The small stage cannot hold all eight samples, so its zone is full.
  await expect.poll(() => overlay.locator('[data-overlay-item^="preview-"]').evaluateAll((els) =>
    els.filter((el) => getComputedStyle(el).visibility === 'hidden').length)).toBeGreaterThan(0)

  await pushMessages(page, [{ id: 'during-preview', text: 'arrives while the samples fill the zone' }])
  await expect(chat.locator('.log')).toContainText('arrives while the samples fill the zone')
  await expect(overlay.locator('[data-overlay-item="during-preview"]')).toHaveCount(0)

  await panel.getByRole('button', { name: 'Stop preview', exact: true }).click()
  await expect(overlay.locator('[data-overlay-item^="preview-"]')).toHaveCount(0)
  await pushMessages(page, [{ id: 'after-preview', text: 'arrives after the preview' }])
  await expect(overlay.locator('[data-overlay-item="after-preview"]')).toBeVisible()
  await expect(overlay.locator('[data-overlay-item="during-preview"]'), 'a skipped message came back as a queue').toHaveCount(0)
})

test('a shown message that a filter hid for a while waits for room when it comes back, instead of being dropped', async ({ page }) => {
  const harness = await mountHarness(
    page,
    { enabled: true, slowModeMs: 0, displayTimeMode: 'manual', displayTimeSec: 15, textAnimation: 'none', emojiAnimation: 'none' },
    { withPlayerStage: true },
  )
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await pushMessages(page, [{ id: 'mention-msg', text: '@bob nice play' }])
  const mention = overlay.locator('[data-overlay-item="mention-msg"]')
  await expect(mention).toBeVisible()

  const chat = harness.getByRole('region', { name: 'Live chat' })
  await chat.getByRole('button', { name: 'Customize over-screen messages', exact: true }).click()
  const mentionFilter = chat.getByRole('dialog', { name: 'Over-screen chat messages' })
    .getByLabel('Hide messages mentioning other viewers', { exact: true })
  await mentionFilter.check()
  await expect(mention).toHaveCount(0)

  // While it is hidden, other messages fill the small stage's zone.
  await pushMessages(page, Array.from({ length: 12 }, (_, index) => ({ id: `fill-${index + 1}`, text: `filler ${index + 1}` })))
  await expect(overlay.locator('[data-overlay-item="fill-1"]')).toBeVisible()

  await mentionFilter.uncheck()
  await expect(mention, 'a message already shown was dropped like a newcomer').toHaveCount(1)
  await expect(mention).toBeHidden()

  // Once a spot frees, it shows again for the rest of its display time.
  await page.evaluate(() => window.__liveChatHarness?.pushPage({ items: [], removedIds: ['fill-1'] }))
  await expect(mention).toBeVisible()
  expectNoOverlap(await visibleOverlayRects(overlay))
})

type ScreenRect = { left: number, top: number, right: number, bottom: number }

const meets = (a: ScreenRect, b: ScreenRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

const screenRectOf = (locator: import('@playwright/test').Locator): Promise<ScreenRect> =>
  locator.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
  })

// Screen boxes of the messages not waiting hidden, to compare with the caption's own box.
const shownScreenRects = (overlay: import('@playwright/test').Locator): Promise<(ScreenRect & { id: string })[]> =>
  overlay.locator('[data-overlay-item]').evaluateAll((els) =>
    els.filter((el) => getComputedStyle(el).visibility !== 'hidden').map((el) => {
      const r = el.getBoundingClientRect()
      return { id: el.getAttribute('data-overlay-item') ?? '', left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    }))

const messagesOnCaption = async (page: import('@playwright/test').Page, overlay: import('@playwright/test').Locator) => {
  const caption = await screenRectOf(page.locator('[data-caption-window]'))
  return (await shownScreenRects(overlay)).filter((rect) => meets(rect, caption)).map((rect) => rect.id)
}

const overlayPositions = (overlay: import('@playwright/test').Locator) =>
  overlay.locator('[data-overlay-item]').evaluateAll((els) =>
    Object.fromEntries(els.map((el) => [el.getAttribute('data-overlay-item'), [(el as HTMLElement).offsetLeft, (el as HTMLElement).offsetTop]])))

const setCaption = (page: import('@playwright/test').Page, text?: string) =>
  page.evaluate((cue) => window.__liveChatHarness?.setCaption(cue), text)

const setControlsVisible = (page: import('@playwright/test').Page, visible: boolean) =>
  page.evaluate((shown) => window.__liveChatHarness?.setControlsVisible(shown), visible)

// How far the caption's bottom edge sits above the player's, once the controls inset has finished moving.
const expectCaptionInset = async (page: import('@playwright/test').Page, insetPx: number) => {
  await expect.poll(async () => {
    const stage = await screenRectOf(page.locator('[data-player-surface]'))
    const caption = await screenRectOf(page.locator('[data-caption-window]'))
    return Math.round(stage.bottom - caption.bottom)
  }).toBe(insetPx)
}

const BOTTOM_CLEAR_SETTINGS = { ...BUSY_SETTINGS, verticalPosition: 'bottom', keepClearOfSubtitles: true }
const ONE_LINE = 'One subtitle line for this scene'

test('keeps Bottom messages off a caption that grows to two lines and rises with the controls, without moving them', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mountHarness(page, BOTTOM_CLEAR_SETTINGS, { withPlayerStage: true, wideStage: true, withPlayerCaptions: true })
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay).toHaveAttribute('data-overlay-anchored', 'true')
  await setCaption(page, ONE_LINE)
  await expect(page.locator('[data-caption-window]')).toBeVisible()

  await pushMessages(page, Array.from({ length: 12 }, (_, index) => ({ id: `cap-${index + 1}`, text: `m${index + 1}` })))
  await expect.poll(async () => (await visibleOverlayRects(overlay)).length).toBe(12)
  const placed = await overlayPositions(overlay)

  await setCaption(page, `${ONE_LINE}\nand a second line below it`)
  await setControlsVisible(page, true)
  await expectCaptionInset(page, 80)
  await expect.poll(() => messagesOnCaption(page, overlay)).toEqual([])
  expect(await overlayPositions(overlay), 'a message moved for the caption').toEqual(placed)
  expect((await visibleOverlayRects(overlay)).length).toBe(12)

  // A caption taller than the band covers some lanes: those messages wait hidden in their own spot.
  await setCaption(page, `${ONE_LINE}\nand a second line below it\na third caption line here\nand a fourth one too`)
  await expect.poll(async () => 12 - (await visibleOverlayRects(overlay)).length).toBeGreaterThan(0)
  expect(await messagesOnCaption(page, overlay)).toEqual([])
  expect(await overlayPositions(overlay)).toEqual(placed)

  await setCaption(page, ONE_LINE)
  await setControlsVisible(page, false)
  await expectCaptionInset(page, 12)
  await expect.poll(async () => (await visibleOverlayRects(overlay)).length).toBe(12)
  expect(await overlayPositions(overlay)).toEqual(placed)
})

test('clears a one-line caption raised by the controls in a 1080p fullscreen player', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await mountHarness(page, BOTTOM_CLEAR_SETTINGS, { withPlayerStage: true, wideStage: true, withPlayerCaptions: true })
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay).toHaveAttribute('data-overlay-anchored', 'true')
  await page.evaluate(() => window.__liveChatHarness?.setFullscreen(true))
  await expect(page.locator('[data-player-surface] [data-over-screen-overlay="true"]')).toBeAttached()
  await expect.poll(() => screenRectOf(page.locator('[data-player-surface]'))).toEqual({ left: 0, top: 0, right: 1920, bottom: 1080 })
  await expect.poll(() => screenRectOf(overlay)).toEqual({ left: 0, top: 0, right: 1920, bottom: 1080 })

  await setCaption(page, ONE_LINE)
  await expectCaptionInset(page, 12)
  await pushMessages(page, Array.from({ length: 12 }, (_, index) => ({ id: `fs-${index + 1}`, text: `m${index + 1}` })))
  await expect.poll(async () => (await visibleOverlayRects(overlay)).length).toBe(12)

  await setControlsVisible(page, true)
  await expectCaptionInset(page, 80)
  await expect.poll(() => messagesOnCaption(page, overlay)).toEqual([])
  expect((await visibleOverlayRects(overlay)).length).toBe(12)
})

test('a caption dragged to the top neither covers nor lifts Bottom messages', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mountHarness(page, BOTTOM_CLEAR_SETTINGS, { withPlayerStage: true, wideStage: true, withPlayerCaptions: true })
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay).toHaveAttribute('data-overlay-anchored', 'true')
  await page.evaluate(() => window.__liveChatHarness?.setCaptionPosition({ x: 0.5, y: 0 }))
  await setCaption(page, ONE_LINE)
  const stage = await screenRectOf(page.locator('[data-player-surface]'))
  await expect.poll(async () => (await screenRectOf(page.locator('[data-caption-window]'))).top - stage.top).toBeLessThan(20)

  await pushMessages(page, Array.from({ length: 12 }, (_, index) => ({ id: `drag-${index + 1}`, text: `m${index + 1}` })))
  await expect.poll(async () => (await visibleOverlayRects(overlay)).length).toBe(12)
  expect(await messagesOnCaption(page, overlay)).toEqual([])
  const lowest = Math.max(...(await shownScreenRects(overlay)).map((rect) => rect.bottom))
  expect(lowest, 'the caption lifted the Bottom messages').toBeGreaterThan(stage.top + 0.6 * (stage.bottom - stage.top))
})

test('a rendition switch or a caption layer that goes away never moves a shown Bottom message', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mountHarness(page, BOTTOM_CLEAR_SETTINGS, { withPlayerStage: true, wideStage: true, withPlayerCaptions: true })
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay).toHaveAttribute('data-overlay-anchored', 'true')
  await setCaption(page, ONE_LINE)
  const layer = page.locator('[data-caption-overlay]')
  await expect(page.locator('[data-caption-window]')).toBeVisible()

  await pushMessages(page, Array.from({ length: 12 }, (_, index) => ({ id: `rend-${index + 1}`, text: `m${index + 1}` })))
  await expect.poll(async () => (await visibleOverlayRects(overlay)).length).toBe(12)
  const placed = await overlayPositions(overlay)
  // The caption re-places messages on the frame after it changes.
  const settled = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0)))))

  // A picture 8px shorter than the player, as a 480p rendition with another aspect ratio draws, sizes cues 0.4px smaller.
  const base = await layer.evaluate((el) => Number.parseFloat((el as HTMLElement).style.fontSize))
  await page.evaluate((px) => window.__liveChatHarness?.setCaptionBaseSize(px), base - 0.4)
  await expect.poll(() => layer.evaluate((el) => Number.parseFloat((el as HTMLElement).style.fontSize))).toBeCloseTo(base - 0.4, 5)
  await settled()
  const switched = await overlayPositions(overlay)
  expect(switched, 'a message moved for the rendition').toEqual(placed)

  await page.evaluate(() => window.__liveChatHarness?.setCaptionLayer(false))
  await expect(layer).toHaveCount(0)
  await settled()
  expect(await overlayPositions(overlay), 'a message moved when the caption layer went away').toEqual(switched)
  expect((await visibleOverlayRects(overlay)).length).toBe(12)
})

test('Top messages stay below the site header when the player scrolls under it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const harness = await mountHarness(page, BUSY_SETTINGS, { withPlayerStage: true, wideStage: true })
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay).toHaveAttribute('data-overlay-anchored', 'true')
  const headerBottom = (await screenRectOf(page.locator('[data-site-header]'))).bottom
  expect(headerBottom).toBeGreaterThan(0)

  await pushMessages(page, Array.from({ length: 6 }, (_, index) => ({ id: `head-${index + 1}`, text: `m${index + 1}` })))
  await expect.poll(async () => (await visibleOverlayRects(overlay)).length).toBe(6)
  const highestShown = async () => Math.min(...(await shownScreenRects(overlay)).map((rect) => rect.top))

  expect((await screenRectOf(overlay)).top).toBeGreaterThan(headerBottom + 0.5)
  await harness.evaluate((el) => { el.scrollTop = 200 })
  await expect.poll(async () => (await screenRectOf(page.locator('[data-player-surface]'))).top).toBeLessThan(headerBottom - 100)
  // The overlay follows the scroll a frame later, so the checks wait for it to reach the header.
  await expect.poll(async () => Math.round((await screenRectOf(overlay)).top)).toBe(Math.round(headerBottom))
  await expect(overlay).toHaveAttribute('data-overlay-anchored', 'true')
  await expect.poll(async () => (await visibleOverlayRects(overlay)).length).toBe(6)
  expect(await highestShown()).toBeGreaterThanOrEqual(headerBottom - 0.5)

  // With the player scrolled away, the messages fall back to the page below the header.
  await harness.evaluate((el) => { el.scrollTop = el.scrollHeight })
  await expect.poll(async () => (await screenRectOf(page.locator('[data-player-surface]'))).bottom).toBeLessThan(headerBottom)
  await expect(overlay).not.toHaveAttribute('data-overlay-anchored', 'true')
  await expect.poll(async () => (await screenRectOf(overlay)).top).toBeGreaterThanOrEqual(headerBottom - 0.5)
  await expect.poll(async () => (await visibleOverlayRects(overlay)).length).toBe(6)
  expect(await highestShown()).toBeGreaterThanOrEqual(headerBottom - 0.5)
})

test('the enlarged Burst emoji stays whole on the top row', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mountHarness(page, {
    enabled: true,
    slowModeMs: 0,
    displayTimeMode: 'manual',
    displayTimeSec: 15,
    verticalPosition: 'top',
    horizontalAlign: 'center',
    emojiAnimation: 'burst',
    emojiOnlyEnlarged: true,
  }, { withPlayerStage: true, wideStage: true })
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay).toHaveAttribute('data-overlay-anchored', 'true')
  await pushMessages(page, [{ id: 'burst-row', text: '🎉🔥🚀' }])
  const item = overlay.locator('[data-overlay-item="burst-row"]')
  await expect(item).toBeVisible()
  await expect(item).toHaveAttribute('data-overlay-animation', 'burst')

  for (const progress of [0.2, 0.5, 0.78, 0.9, 0.99]) {
    const { top, stageTop } = await item.evaluate((el, at) => {
      const duration = Number(el.getAttribute('data-overlay-duration-ms'))
      for (const animation of el.getAnimations()) {
        animation.pause()
        animation.currentTime = at * duration
      }
      return { top: el.getBoundingClientRect().top, stageTop: el.parentElement!.getBoundingClientRect().top }
    }, progress)
    expect(top, `the Burst emoji is cut at ${progress * 100}%`).toBeGreaterThanOrEqual(stageTop - 0.5)
  }
})
