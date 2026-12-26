/**
 * A poster of one clear pixel for a video without a frame yet. The window of an Android app draws a grey sign of its own over a
 * video that has no poster (Android 17 with WebView 149, measured 2026-12-26).
 */
export const CLEAR_POSTER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

// a page in such a window has no Notification, whatever the app calls itself
const inAndroidApp = /Android/.test(navigator.userAgent) && !('Notification' in window)

/**
 * Lets a video that waits show its first frame there, once its length is known. Without the poster the sign is back until the video
 * plays or jumps, and a poster that stays hides the frame. So the video jumps to where it is.
 */
export const showFirstFrame = (video: HTMLVideoElement) => {
  if (inAndroidApp && video.paused) video.currentTime += 0
}
