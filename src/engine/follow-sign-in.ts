import { accountsListReportsSignOut, ACCOUNTS_LIST_URL, accountsListBody } from './account-status'
import { mountHiddenFrame } from './agent-host'
import { AGENT_PAGE_ORIGIN, AGENT_PAGE_URL } from './agent-protocol'
import { loadedLib, waitForBroker } from './platform'
import { looksForSavedSignIn, noSavedSignInToday } from './saved-sign-in'
import { applyLateSession } from './session-recovery'
import { markSignedIn, readSignedIn, storeFollow } from './signed-in'

// it runs in the page, which gets its text alone, and the cookie it signs with stays there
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
  return { status: response.status, text: await response.text() }
}

let looking = false

/**
 * Opens the sign-in to YouTube that the person saved to their FKN account on another device, where nobody signed in here.
 * FKN brings its cookies to a page on FTube's own jar, and YouTube says whether they still work.
 */
export const followSignIn = async () => {
  if (looking || document.hidden || !looksForSavedSignIn()) return
  looking = true
  const iframe = mountHiddenFrame()
  try {
    const { attachFrame } = await waitForBroker()
    const frame = await attachFrame({ iframe, blank: { url: AGENT_PAGE_URL }, cookies: 'synced' })
    const answer = await frame.evaluate(askAccounts, { url: ACCOUNTS_LIST_URL, origin: AGENT_PAGE_ORIGIN, body: accountsListBody() })
    if (!answer || answer.status === 401 || (answer.status === 200 && accountsListReportsSignOut(answer.text))) noSavedSignInToday()
    else if (answer.status === 200 && !readSignedIn()) {
      markSignedIn('cloud')
      applyLateSession({ cookie: 'followed' })
    }
  } catch (error) {
    if (loadedLib()?.isPermissionDenied(error)) storeFollow('off')
  } finally {
    iframe.remove()
    looking = false
  }
}
