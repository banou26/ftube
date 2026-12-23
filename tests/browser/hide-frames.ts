/**
 * Runs in the page and keeps the frames that `selector` names out of sight. FKN's library writes the whole inline style of
 * its frame as it starts (since 0.9.108): that beats every stylesheet and drops what the frame said before, so it is said again.
 */
export const hideFrames = (selector: string) => {
  const hide = () => {
    for (const frame of document.querySelectorAll<HTMLIFrameElement>(selector)) {
      if (frame.style.visibility !== 'hidden') frame.style.setProperty('visibility', 'hidden', 'important')
    }
  }
  new MutationObserver(hide).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'title'] })
}
