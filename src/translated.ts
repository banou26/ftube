import { options } from 'preact'

// Chrome 159 and Google's widget replace text with a <font> (measured 2026-12-26). Preact keeps updating the detached text.
// This handles those wrappers only. A translator that substitutes plain text nodes has no such marker.
const translations = new WeakMap<Node, Element>()

const isTranslation = (node?: Node | null): node is Element => node?.nodeName === 'FONT'

const watcher = new MutationObserver((changes) => {
  for (const { target, type, addedNodes, removedNodes: [text], previousSibling, nextSibling } of changes) {
    if (type === 'characterData') {
      // back in its place, it is translated anew
      translations.get(target)?.replaceWith(target)
      translations.delete(target)
      continue
    }
    const translation = [addedNodes[0], previousSibling, nextSibling].find(isTranslation)
    if (!translation || text?.nodeType !== Node.TEXT_NODE || text.isConnected) continue
    translations.set(text, translation)
    watcher.observe(text, { characterData: true })
  }
})

/** Keeps changing text in sync with translations wrapped in <font>. */
export const followTranslation = () => {
  watcher.observe(document, { childList: true, subtree: true })
  const { unmount } = options
  options.unmount = (vnode) => {
    unmount?.(vnode)
    // `__e` is Preact's name for the node that it drew
    const drawn = (vnode as { __e?: Node }).__e
    if (drawn?.nodeType === Node.TEXT_NODE) translations.get(drawn)?.remove()
  }
}
