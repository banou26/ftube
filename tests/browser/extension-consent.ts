import type { Frame, Page } from '@playwright/test'

import { expect } from './test'

const reasons = {
  signIn: 'Use your YouTube session on this browser in FTube',
  history: 'Import your watch history from YouTube on this browser',
}

/** Only the installed extension can supply this consent frame. */
export const isExtensionPrompt = (frame: Frame) =>
  /^chrome-extension:\/\/[^/]+\/src\/permission\/prompt\//.test(frame.url())

/** Answer the single YouTube permission on the 0.1.65 or 0.1.66 card, respecting its reading delay. */
export const answerExtensionPrompt = async (
  page: Page, request: keyof typeof reasons, decision: 'allow' | 'deny' | 'dismiss',
) => {
  const prompts = () => page.frames().filter(isExtensionPrompt)
  await expect.poll(() => prompts().length, { timeout: 20_000 }).toBe(1)
  const prompt = prompts()[0]!
  const button = (name: string) => prompt.getByRole('button', { name, exact: true })
  await expect(prompt.getByText(reasons[request])).toBeVisible({ timeout: 15_000 })

  // On 0.1.65 Allow selects a row. Only the checkbox card uses Allow to submit.
  const checkbox = prompt.getByRole('checkbox')
  const usesCheckbox = await checkbox.count() > 0
  if (usesCheckbox) {
    await expect(checkbox).toHaveAccessibleName(/\bwww\.youtube\.com\b/)
    await expect(checkbox).toBeChecked()
  }
  if (decision === 'deny') {
    await (usesCheckbox ? checkbox : button('Deny')).click()
    if (usesCheckbox) await expect(checkbox).not.toBeChecked()
  }
  const actions = {
    allow: usesCheckbox ? 'Allow' : 'Apply',
    deny: 'Deny all & continue',
    dismiss: usesCheckbox ? 'Not now' : 'Cancel',
  }
  const action = button(actions[decision])
  await expect(action).toBeEnabled({ timeout: 15_000 })
  await action.click({ timeout: 15_000 })
  await expect.poll(() => prompts().length).toBe(0)
}
