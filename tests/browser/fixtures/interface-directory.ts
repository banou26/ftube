import type { Remote } from 'osra'
import type { BrowseRead, InterfaceHost } from '../../../src/interfaces/protocol'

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
      article button { display:block; padding:4px 0; color:#184a3c; background:none; text-align:left }
      article button:first-child { font-weight:bold }
      a { color:#145344 }
      main[data-mode=player] .directory :is(header, nav, h2, .watch) { display:none }
    </style>
    <header role="search"><h1>Studio</h1><input aria-label="Search videos"><button type="button">Search</button></header>
    <nav aria-label="Explore"></nav>
    <section aria-live="polite"></section>
  `
  directory.className = 'directory'
  const input = directory.querySelector('input')!
  const results = directory.querySelector('section')!
  const discussion = document.createElement('div')
  let details: string | undefined
  let player: string | undefined
  let revision = 0
  const button = (title: string, run: () => void) => {
    const node = document.createElement('button')
    node.textContent = title
    node.onclick = run
    return node
  }
  const open = (video: string, seconds?: number) => {
    if (!player) void host.open(seconds === undefined ? { video } : { video, seconds })
    else if (details === video && seconds !== undefined) void host.command({ action: 'seek', player, seconds })
  }
  const load = async (request: BrowseRead, commentsFor?: string) => {
    const id = ++revision
    const more = request.kind === 'more.v1'
    if (!more && !commentsFor) {
      details = undefined
      results.textContent = 'Loading…'
    }
    const result = await host.read(request)
    if (id !== revision) return
    if (!more && !commentsFor) results.replaceChildren()
    const rows = commentsFor ? discussion : results
    if (result.kind === 'error') {
      rows.append('Could not load. Try again.')
      return
    }
    if (result.kind === 'video') {
      const { video, comments, description } = result
      const title = document.createElement('h2')
      title.textContent = video.title
      const body = document.createElement('p')
      body.textContent = description ?? ''
      const watch = button('Watch in FTube', () => open(video.ref))
      watch.className = 'watch'
      details = video.ref
      discussion.replaceChildren()
      results.append(title, body, watch, discussion)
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
        row.append(button(video.title, () => void load({ kind: 'video.v1', video: video.ref })))
        const channel = video.channel
        if (channel) row.append(button(channel.name, () => void load({ kind: 'channel.v1', channel: channel.ref })))
        results.append(row)
      }
      if (!more && result.items.length === 0) results.append('No videos found.')
    } else if (commentsFor) {
      for (const comment of result.items) {
        const row = document.createElement('p')
        if (comment.author) row.append(comment.author + ' ')
        for (const run of comment.runs) {
          if (!run.url) {
            row.append(run.text)
            continue
          }
          const link = document.createElement('a')
          link.textContent = run.text
          link.href = run.url
          link.onclick = event => {
            event.preventDefault()
            open(commentsFor, run.seconds)
          }
          row.append(link)
        }
        discussion.append(row)
      }
    }
    const page = result.next
    if (page) {
      const next = button('More results', () => {
        next.remove()
        void load({ kind: 'more.v1', page }, commentsFor)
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
  for (const topic of ['Music', 'Gaming', 'Sports', 'Learning', 'Technology'] as const) {
    nav.append(button(topic, () => void load({ kind: 'explore.v1', topic })))
  }
  return {
    start() {
      if (!revision) void load({ kind: 'explore.v1', topic: 'Technology' })
    },
    browse(comments: boolean) {
      player = undefined
      results.hidden = false
      discussion.hidden = !comments
      return directory
    },
    watch(video: string, ref: string, comments: boolean) {
      player = ref
      results.hidden = video !== details
      discussion.hidden = !comments
      return directory
    },
  }
}
