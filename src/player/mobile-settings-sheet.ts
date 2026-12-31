export const MOBILE_SETTINGS_MAX_WIDTH = 640

/**
 * Uses the portaled bottom-sheet settings drawer on narrow mobile screens for main/fullscreen players,
 * leaving small floating miniplayer windows with their anchored menu.
 */
export const shouldUseMobileSettingsSheet = ({
  viewportWidth,
  miniplayer,
}: {
  viewportWidth: number
  miniplayer: boolean
}): boolean => !miniplayer && viewportWidth > 0 && viewportWidth <= MOBILE_SETTINGS_MAX_WIDTH
