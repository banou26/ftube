/**
 * The WEB accounts_list response context describes the current account. Another
 * item's loggedOut field can describe something else. For an unfamiliar or
 * incomplete response keep the previous conservative sign-out check.
 */
export const accountsListReportsSignOut = (text: string): boolean => {
  try {
    const reply = JSON.parse(text) as {
      responseContext?: { mainAppWebResponseContext?: { loggedOut?: unknown } }
    } | null
    const loggedOut = reply?.responseContext?.mainAppWebResponseContext?.loggedOut
    if (typeof loggedOut === 'boolean') return loggedOut
  } catch {
    // A truncated response can still carry an explicit sign-out.
  }
  return /"loggedOut"\s*:\s*true/.test(text)
}
