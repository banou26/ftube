export const MOBILE_SETTINGS_MAX_WIDTH = 640

/**
 * Uses the portaled bottom-sheet settings drawer on narrow mobile screens for main/fullscreen players,
 * leaving small floating miniplayer and Document PiP windows with their anchored menu.
 */
export const shouldUseMobileSettingsSheet = ({
  viewportWidth,
  inDocumentPip,
  miniplayer,
}: {
  viewportWidth: number
  inDocumentPip: boolean
  miniplayer: boolean
}): boolean => !inDocumentPip && !miniplayer && viewportWidth > 0 && viewportWidth <= MOBILE_SETTINGS_MAX_WIDTH
