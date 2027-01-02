import type { Remote } from 'osra'
import type { BrowseRead, InterfaceHost, InterfaceView } from '../../../src/interfaces/protocol'

type DirectoryView = Extract<InterfaceView, { mode: 'browse' }>

const createPage = (query: string, request?: BrowseRead) => {
  const results = document.createElement('section')
  results.setAttribute('aria-live', 'polite')
  return {
    query, request, results, discussion: document.createElement('div'),
    details: undefined as string | undefined, interrupted: false,
  }
}

/** The private fixture uses only public types. Its links point to FTube even inside FKN. */
export const createDirectory = (host: Remote<InterfaceHost>) => {
  const directory = document.createElement('div')
  directory.innerHTML = `
    <style>
      header { display:flex; align-items:center; flex-wrap:wrap; gap:12px }
      header h1 { margin:0 auto 0 0 }
      input { min-width:0; flex:1; font:inherit; background:white; color:#132524; padding:9px; border:1px solid #788983 }
      section { margin-top:18px; max-width:68ch; overflow-wrap:anywhere }
      article { padding:12px 0; border-bottom:1px solid #c7cfc6 }
      article a { display:block; width:fit-content; padding:4px 0; color:#184a3c }
      article a:first-child { font-weight:bold }
      a:focus-visible { outline:2px solid #184a3c; outline-offset:2px }
      a { color:#145344 }
      .directory [role=alert] { background:#f4f3eb; color:#132524; margin:0; padding:12px }
      main[data-mode=player] .directory :is(header, nav, h2, .watch) { display:none }
    </style>
    <header role="search"><h1>Studio</h1><input aria-label="Search videos"><button type="button">Search</button></header>
    <nav aria-label="Explore"></nav>
    <p role="alert" hidden></p>
  `
  directory.className = 'directory'
  const input = directory.querySelector('input')!
  const failure = directory.querySelector('p')!
  const pages = new Map<string, ReturnType<typeof createPage>>()
  let page = createPage('')
  directory.append(page.results)
  let view: DirectoryView
  let revision: number
  let player: string | undefined
  let sequence = 0
  let started = false
  const show = (next: typeof page) => {
    if (page !== next) page.results.replaceWith(next.results)
    page = next
    input.value = next.query
  }
  const button = (title: string, run: () => void) => {
    const node = document.createElement('button')
    node.textContent = title
    node.onclick = run
    return node
  }
  const reload = button('Reload results', () => {
    if (page.details) void load({ kind: 'comments.v1', video: page.details }, page.details)
    else if (page.request) void load(page.request)
  })
  directory.append(reload)
  const recovery = () => {
    reload.textContent = page.details ? 'Reload comments' : 'Reload results'
    reload.hidden = !page.interrupted || page.results.hidden || (page.details ? page.discussion.hidden : !!player)
  }
  const fail = (message = 'Could not load. Try again.') => {
    failure.textContent = message
    failure.hidden = false
    recovery()
  }
  let action = 0
  const newTab = async (ref: string) => {
    const id = sequence
    const attempt = ++action
    failure.hidden = true
    const status = await host.openLink({ revision, ref, disposition: 'new-tab' }).catch(() => undefined)
    if (id === sequence && attempt === action && status !== 'requested') fail('Could not open the link. Try again.')
  }
  const anchor = (text: string, href: string, ref: string, select: () => void) => {
    const a = document.createElement('a')
    a.href = href
    a.rel = 'noopener noreferrer'
    a.textContent = text
    a.onclick = event => {
      event.preventDefault()
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) void newTab(ref)
      else select()
    }
    a.onauxclick = event => {
      if (event.button !== 1) return
      event.preventDefault()
      void newTab(ref)
    }
    return a
  }
  const open = async (video: string, seconds?: number) => {
    const id = sequence
    const attempt = ++action
    failure.hidden = true
    if (!player) {
      const status = await host.open(seconds === undefined ? { video } : { video, seconds }).catch(() => undefined)
      if (id === sequence && attempt === action && status !== 'requested') fail('Could not open. Select the video again.')
    } else if (page.details === video && seconds !== undefined) {
      const status = await host.command({ action: 'seek', player, seconds }).catch(() => undefined)
      if (id === sequence && attempt === action && status !== 'ok') fail('Could not seek. Try again.')
    }
  }
  const load = async (request: BrowseRead, commentsFor?: string) => {
    const id = ++sequence
    const more = request.kind === 'more.v1'
    const newPage = !more && !commentsFor
    const query = request.kind === 'search.v1' ? request.query : request.kind === 'home.v1' ? '' : input.value
    failure.hidden = true
    reload.hidden = true
    // A consumed continuation cannot be replayed. Keep the original request for an explicit fresh read.
    if (!newPage) page.interrupted = true
    if (newPage && !view.navigation) {
      show(createPage(query, request))
      page.results.textContent = 'Loading…'
    }
    const result = await host.read(request).catch(() => undefined)
    if (id !== sequence) return
    if (request.kind === 'home.v1' && (result?.kind !== 'videos' || !result.items.length)) {
      void load({ kind: 'explore.v1', topic: 'Technology' })
      return
    }
    if (newPage && !view.navigation) page.results.replaceChildren()
    if (!result || result.kind === 'error') return fail()
    // FTube saves the old scroll position when it accepts the route. Keep the old rows mounted until then.
    if (newPage && view.navigation) {
      const route = result.kind !== 'comments' && result.route
      directory.inert = true
      const accepted = route && await host.navigate({ revision: view.revision, route }).catch(() => 'denied')
      if (id !== sequence) return
      directory.inert = false
      if (!route || accepted !== 'ok') return fail()
      show(createPage(query, request))
      pages.set(route, page)
      if (pages.size > 24) pages.delete(pages.keys().next().value!)
    }
    page.interrupted = false
    const { results, discussion } = page
    const rows = commentsFor ? discussion : results
    if (result.kind === 'video') {
      const { video, comments, description } = result
      const title = document.createElement('h2')
      title.textContent = video.title
      const body = document.createElement('p')
      body.textContent = description ?? ''
      const watch = button('Watch in FTube', () => void open(video.ref))
      watch.className = 'watch'
      page.details = video.ref
      results.append(title, body, watch, button('Open in new tab', () => void newTab(video.ref)), discussion)
      if (comments) void load({ kind: 'comments.v1', video: video.ref }, video.ref)
      return
    }
    if (result.kind === 'videos') {
      if (result.channel) {
        const heading = document.createElement('h2')
        heading.textContent = result.channel.name
        results.append(heading)
      }
      for (const video of result.items) {
        const row = document.createElement('article')
        row.append(anchor(video.title, video.url, video.ref, () => void load({ kind: 'video.v1', video: video.ref })))
        const channel = video.channel
        if (channel) row.append(anchor(channel.name, channel.url, channel.ref, () => void load({ kind: 'channel.v1', channel: channel.ref })))
        results.append(row)
      }
      if (!more && result.items.length === 0) results.append('No videos found.')
    } else if (commentsFor) {
      if (!more) discussion.replaceChildren()
      for (const comment of result.items) {
        const row = document.createElement('p')
        if (comment.author) row.append(comment.author + ' ')
        for (const run of comment.runs) {
          if (!run.url || !run.ref) {
            row.append(run.text)
            continue
          }
          row.append(anchor(run.text, run.url, run.ref, () => void open(commentsFor, run.seconds)))
        }
        discussion.append(row)
      }
    }
    const cursor = result.next
    if (cursor) {
      const next = button('More results', () => {
        next.remove()
        void load({ kind: 'more.v1', page: cursor }, commentsFor)
      })
      rows.append(next)
    }
  }
  const search = () => {
    if (input.value.trim()) void load({ kind: 'search.v1', query: input.value })
  }
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing && !event.repeat) search()
  }
  directory.querySelector('button')!.onclick = search
  const nav = directory.querySelector('nav')!
  const home = button('Home', () => void load({ kind: 'home.v1' }))
  nav.append(home)
  for (const topic of ['Music', 'Gaming', 'Sports', 'Learning', 'Technology'] as const) {
    nav.append(button(topic, () => void load({ kind: 'explore.v1', topic })))
  }
  return {
    start() {
      if (started) return
      started = true
      void load(view.home ? { kind: 'home.v1' } : { kind: 'explore.v1', topic: 'Technology' })
    },
    browse(next: DirectoryView) {
      sequence++
      view = next
      home.hidden = !view.home
      revision = next.revision
      const entry = next.navigation?.entry
      if (entry !== undefined) {
        const saved = pages.get(entry)
        if (!saved) return null
        show(saved)
      }
      directory.inert = false
      failure.hidden = true
      player = undefined
      page.results.hidden = false
      page.discussion.hidden = !next.comments
      recovery()
      return directory
    },
    watch(video: string, ref: string, comments: boolean, nextRevision: number) {
      sequence++
      revision = nextRevision
      directory.inert = false
      failure.hidden = true
      player = ref
      page.results.hidden = video !== page.details
      page.discussion.hidden = !comments
      recovery()
      return directory
    },
  }
}
