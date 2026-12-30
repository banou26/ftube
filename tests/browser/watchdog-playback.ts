import type { Locator } from '@playwright/test'

/** Keep the watchdog's original failure line. Only fixed fields belong in the public run log. */
export const checkPlayback = async (player: Locator, check: () => Promise<void>) => {
  try {
    await check()
  } catch (error) {
    const state = await player.evaluateAll(([root]) => {
      const video = root?.querySelector('video')
      const notice = root?.querySelector('[data-refusal], .playback-status, .status')
      const actions = [...(notice?.querySelectorAll('button') ?? [])].map(button => button.textContent?.trim())
      return {
        player: !root ? null : root.hasAttribute('data-short-id') ? 'short' : 'watch',
        loginRequired: notice?.getAttribute('data-playability-status') === 'LOGIN_REQUIRED',
        signIn: actions.includes('Sign in'),
        retry: actions.includes('Retry'),
        video: video ? {
          currentTime: video.currentTime,
          readyState: video.readyState,
          paused: video.paused,
          visible: video.checkVisibility({ visibilityProperty: true }),
          error: video.error?.code ?? null,
        } : null,
      }
    }).catch(() => null)
    console.log('watchdog playback', JSON.stringify(state))
    throw error
  }
}
