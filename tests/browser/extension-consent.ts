import type { Frame, Page } from '@playwright/test'

import { expect } from './test'

const reasons = {
  signIn: 'Use your YouTube session on this browser in FTube',
  history: 'Import your watch history from YouTube on this browser',
}

/** Only the installed extension can supply this consent frame. */
export const isExtensionPrompt = (frame: Frame) =>
  /^chrome-extension:\/\/[^/]+\/src\/permission\/prompt\//.test(frame.url())

/** Answers the single YouTube permission on the extension's card, respecting its reading delay. */
export const answerExtensionPrompt = async (
  page: Page, request: keyof typeof reasons, decision: 'allow' | 'deny' | 'dismiss',
) => {
  const prompts = () => page.frames().filter(isExtensionPrompt)
  await expect.poll(() => prompts().length, { timeout: 20_000 }).toBe(1)
  const prompt = prompts()[0]!
  await expect(prompt.getByText(reasons[request])).toBeVisible({ timeout: 15_000 })

  const checkbox = prompt.getByRole('checkbox')
  await expect(checkbox).toHaveAccessibleName(/\bwww\.youtube\.com\b/)
  await expect(checkbox).toBeChecked()
  // by its mark: what the button says follows the permission's duration and the extension's version
  const action = prompt.locator(`[data-fkn-consent="${decision === 'dismiss' ? 'dismiss' : 'submit'}"]`)
  // until then the card also ignores a press on its checkbox
  await expect(action).toBeEnabled({ timeout: 15_000 })
  if (decision === 'deny') {
    await checkbox.click()
    await expect(checkbox).not.toBeChecked()
  }
  await action.click({ timeout: 15_000 })
  await expect.poll(() => prompts().length).toBe(0)
}
