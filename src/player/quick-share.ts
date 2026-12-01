/** Returns true when clicking Share should copy the URL directly rather than opening the Share dialog. */
export const shouldQuickShare = (quickShareButton: boolean, shiftKey: boolean): boolean => quickShareButton !== shiftKey

/** Tooltip text for Share triggers reflecting the current Quick share preference and Shift modifier hint. */
export const shareButtonTitle = (quickShareButton: boolean, copied: boolean): string => {
  if (copied) return 'Link copied'
  return quickShareButton
    ? 'Quick share (copy link; Shift+click for Share)'
    : 'Share (Shift+click to copy link)'
}

/** Copies `url` using the trigger element's window clipboard (supporting Document PiP) or global `navigator.clipboard`. */
export const copyShareLink = async (url: string, target?: Element | null): Promise<boolean> => {
  const clipboard = target?.ownerDocument?.defaultView?.navigator.clipboard ?? navigator.clipboard
  if (!clipboard?.writeText) return false
  try {
    await clipboard.writeText(url)
    return true
  } catch {
    return false
  }
}
