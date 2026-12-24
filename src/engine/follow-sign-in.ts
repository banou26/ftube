import { openFollowedSignIn } from '../sign-in'
import { accountsListReportsSignOut, ACCOUNTS_LIST_URL, accountsListBody } from './account-status'
import { mountHiddenFrame } from './agent-host'
import { AGENT_PAGE_ORIGIN, AGENT_PAGE_URL } from './agent-protocol'
import { loadedLib, waitForBroker } from './platform'
import { lookedForSavedSignIn, looksForSavedSignIn } from './saved-sign-in'
import { readSignedIn, storeFollow } from './signed-in'

// it is sent to the page as text, so it uses nothing from around it. The cookie it signs with stays there
const askAccounts = async ({ url, origin, body }: { url: string, origin: string, body: string }) => {
  const key = /(?:^|;\s*)(?:SAPISID|__Secure-3PAPISID)=([^;\s]+)/.exec(document.cookie)?.[1]
  if (!key) return undefined
  const seconds = Math.floor(Date.now() / 1000)
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(`${seconds} ${key} ${origin}`))
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'authorization': `SAPISIDHASH ${seconds}_${hash}`, 'x-goog-authuser': '0' },
    body,
  })
  return response.ok ? response.text() : undefined
}

let looking = false

/**
 * Opens the sign-in to YouTube that the person saved to their FKN account on another device, where nobody is signed in here.
 * FKN brings its cookies to a page on FTube's own jar, and YouTube says whether they still work.
 */
export const followSignIn = async () => {
  if (looking || document.hidden || !looksForSavedSignIn()) return
  looking = true
  const iframe = mountHiddenFrame()
  try {
    const { attachFrame } = await waitForBroker()
    const frame = await attachFrame({ iframe, blank: { url: AGENT_PAGE_URL }, cookies: 'synced' })
    // before the page runs anything: FKN asks the person first, and a question they leave open must not come back at each visit
    lookedForSavedSignIn('day')
    const answer = await frame.evaluate(askAccounts, { url: ACCOUNTS_LIST_URL, origin: AGENT_PAGE_ORIGIN, body: accountsListBody() })
    // FKN opens the page without the account's copy where that takes too long
    if (!answer) lookedForSavedSignIn('hour')
    else if (!accountsListReportsSignOut(answer) && !readSignedIn()) openFollowedSignIn()
  } catch (error) {
    const lib = loadedLib()
    if (lib?.isLocatorDenied(error) || lib?.isPermissionDenied(error)) storeFollow('off')
  } finally {
    iframe.remove()
    looking = false
  }
}
