import { options } from 'preact'

// A browser's translator takes a text off the page and puts a <font> with the translation in its place. What Preact writes from then
// on goes into the text that nobody sees, so the player's clock stands still and "Follow" stays "Follow", and one that it takes away
// leaves its translation behind (Chrome 159 and Google's widget, 2026-12-26).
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

/** Keeps the page's texts up to date while the browser translates it. */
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
