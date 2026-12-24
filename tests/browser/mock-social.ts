import type { ShareAnswer } from '@banou/social'
import type { Page } from '@playwright/test'

/** What Social answers an app, as `@banou/social`'s `Access`. */
export type MockAccess =
  | { ready: true, posts: string[], activity: boolean, asked: string[], friends?: boolean, shownToFriends?: boolean, integrations?: { discord: string } }
  | { ready: false, reason: 'signed-out' | 'locked' | 'setup' | 'unavailable' }

/** Social with nothing allowed or asked, as it answers an app it was never installed for. */
export const NOTHING: MockAccess = { ready: true, posts: [], activity: false, asked: [] }
/** Social allowing both what FTube posts and its live activity, with Discord connected. */
export const ALLOWED: MockAccess = { ready: true, posts: ['watched'], activity: true, asked: [], integrations: { discord: 'connected' } }

/** One call to the fake `@banou/social`, with whether the page had a user activation then (a popup opens only with one). */
export type MockSocialCall = {
  method: string
  payload?: unknown
  active?: boolean
}

// `src/social/live-activity-bridge.ts` served in its place: `@banou/social` as FTube calls it, over the access kept in
// sessionStorage, so a spec writes there what the person allowed in Social's popup. An ask records the ask, as Social
// does until the person allows it there; a stop takes it away. A session's sets and ends are recorded, an activity or
// nothing as null, where a session showing nothing sends no null, as the library's does. A listener hears an answer only
// when it differs from the one before, as there.
const MOCK_SOCIAL_BRIDGE_JS = `
const KEY = '__mockSocialAccess'
const NOTHING = { ready: true, posts: [], activity: false, asked: [] }
const record = (method, payload) => {
  const active = navigator.userActivation ? navigator.userActivation.isActive : undefined
  window.__mockSocialCalls = window.__mockSocialCalls || []
  window.__mockSocialCalls.push(payload === undefined ? { method, active } : { method, payload, active })
}
const read = () => {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) || 'null') || NOTHING
  } catch {
    return NOTHING
  }
}
const write = (access) => {
  sessionStorage.setItem(KEY, JSON.stringify(access))
  return access
}
const listeners = new Map()
const tell = (access) => {
  const said = JSON.stringify(access)
  for (const [listener, last] of listeners) {
    if (last === said) continue
    listeners.set(listener, said)
    listener(access)
  }
  return access
}
const social = {
  access: async () => {
    record('access')
    return read()
  },
  onAccess: (listener) => {
    record('onAccess')
    listeners.set(listener, '')
    queueMicrotask(() => { if (!sessionStorage.getItem('__mockSocialQuiet')) tell(read()) })
    return () => { listeners.delete(listener) }
  },
  ask: async (want) => {
    record('ask', want)
    const now = read()
    if (now.ready) {
      const asked = new Set(now.asked)
      if (want.posts && !want.posts.every(kind => now.posts.includes(kind))) asked.add('posts')
      if (want.activity && !now.activity) asked.add('activity')
      if (want.friends && !now.friends) asked.add('friends')
      tell(write({ ...now, asked: [...asked] }))
    }
    await window.__mockSocialPopup
    return tell(read())
  },
  setup: (view) => {
    record('setup', view === undefined ? null : view)
    return Promise.resolve(tell(read()))
  },
  stop: async (...what) => {
    record('stop', what)
    const now = read()
    if (!now.ready) return tell(now)
    return tell(write({
      ...now,
      posts: what.includes('posts') ? [] : now.posts,
      ...(what.includes('activity') ? { activity: false, shownToFriends: undefined, integrations: undefined } : {}),
      asked: now.asked.filter(one => !what.includes(one)),
    }))
  },
  post: async (post) => {
    record('post', post)
    const now = read()
    if (!now.ready) return { ok: false, reason: now.reason }
    return now.posts.includes(post.kind) ? { ok: true, id: 'mock-post' } : { ok: false, reason: 'not-allowed' }
  },
  share: (shared) => {
    record('share', shared)
    return Promise.resolve(JSON.parse(sessionStorage.getItem('__mockSocialShare') || '{"ok":true,"sent":true}'))
  },
  activity: () => {
    record('activity')
    let over = false
    let shows = false
    return {
      set: (activity) => {
        if (over || (activity === null && !shows)) return
        shows = activity !== null
        record('set', activity)
      },
      end: () => {
        if (over) return
        over = true
        record('end')
      },
    }
  },
}
window.__mockSocialAnswer = () => {
  sessionStorage.removeItem('__mockSocialQuiet')
  tell(read())
}
let loaded
export const loadLiveActivitySocial = async () => {
  window.__mockSocialLoaded = (window.__mockSocialLoaded || 0) + 1
  loaded = social
  return social
}
export const loadedLiveActivitySocial = () => loaded
`

/** Serves the fake `@banou/social` to the page, answering `initial` until a spec or a call changes it. */
export const installMockSocial = async (page: Page, initial: MockAccess = ALLOWED) => {
  await page.route('**/src/social/live-activity-bridge.ts*', route =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK_SOCIAL_BRIDGE_JS }))
  await page.addInitScript((access) => {
    if (!sessionStorage.getItem('__mockSocialAccess')) sessionStorage.setItem('__mockSocialAccess', JSON.stringify(access))
  }, initial)
}

/** Keeps Social's first answer back, as it is for some seconds on a fresh page, until the returned call gives it. */
export const holdSocialAnswer = async (page: Page) => {
  await page.addInitScript(() => sessionStorage.setItem('__mockSocialQuiet', '1'))
  return () => tellMockAccess(page)
}

/** Has Social tell the page what it answers now. */
export const tellMockAccess = (page: Page) =>
  page.evaluate(() => (window as unknown as { __mockSocialAnswer: () => void }).__mockSocialAnswer())

/** Leaves Social's popup open after the next ask, until the returned call closes it. */
export const holdSocialPopup = async (page: Page) => {
  await page.evaluate(() => {
    const { promise, resolve } = Promise.withResolvers<void>()
    Object.assign(window, { __mockSocialPopup: promise, __mockSocialClose: resolve })
  })
  return () => page.evaluate(() => (window as unknown as { __mockSocialClose: () => void }).__mockSocialClose())
}

/** Writes what Social answers from now on, as the person allowing or stopping it in Social's popup. */
export const setMockAccess = (page: Page, access: MockAccess) =>
  page.evaluate(next => sessionStorage.setItem('__mockSocialAccess', JSON.stringify(next)), access)

/** What Social's share answers from now on: whether the person sent the link, or why no window opened. */
export const setMockShare = (page: Page, answer: ShareAnswer) =>
  page.evaluate(next => sessionStorage.setItem('__mockSocialShare', JSON.stringify(next)), answer)

export const readSocialCalls = (page: Page) =>
  page.evaluate(() => ((window as unknown as { __mockSocialCalls?: MockSocialCall[] }).__mockSocialCalls ?? []))

/** The live activity each session set, in order, an activity or nothing as null. */
export const readSets = async (page: Page) =>
  (await readSocialCalls(page)).filter(call => call.method === 'set').map(call => call.payload as Record<string, unknown> | null)

export const readSocialLoadCount = (page: Page) =>
  page.evaluate(() => ((window as unknown as { __mockSocialLoaded?: number }).__mockSocialLoaded ?? 0))
