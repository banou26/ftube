import { registerInterface } from '@banou/ftube-ui'

registerInterface(['browse'], ({ host, signal }) => {
  const main = document.createElement('main')
  document.body.replaceChildren(main)
  signal.addEventListener('abort', () => main.remove(), { once: true })

  return {
    display(view, viewSignal) {
      document.documentElement.dir = view.direction
      document.documentElement.style.colorScheme = view.theme
      main.style.paddingTop = view.inset + 'px'
      main.innerHTML = `
        <style>
          body { margin: 0; overflow: hidden; font: 1rem system-ui; background: Canvas; color: CanvasText }
          main { max-width: 42rem; margin: auto; padding: 0 1rem 1rem }
          header { display: flex; gap: .5rem }
          input, button { font: inherit; min-height: 44px; padding-inline: .75rem }
          input { flex: 1; min-width: 0 }
          button:enabled { cursor: pointer }
          :focus-visible { outline: 3px solid Highlight; outline-offset: 2px }
          section button { display: block; width: 100%; margin-top: .5rem; text-align: start;
            white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
        </style>
        <h1>FTube</h1>
        <header role="search">
          <input aria-label="Search videos" maxlength="256" enterkeyhint="search" dir="auto">
          <button type="button">Search</button>
        </header>
        <p role="status"></p>
        <section aria-label="Results"></section>
      `
      const input = main.querySelector('input')!
      const submit = main.querySelector('button')!
      const status = main.querySelector('p')!
      const results = main.querySelector('section')!
      const layout = () => ({ height: main.offsetHeight, video: null })
      const resize = new ResizeObserver(() => {
        if (!viewSignal.aborted) void host.layout({ revision: view.revision, ...layout() }).catch(() => {})
      })
      resize.observe(main)
      viewSignal.addEventListener('abort', () => resize.disconnect(), { once: true })

      if (view.mode !== 'browse') {
        input.disabled = true
        submit.disabled = true
        input.value = 'Nature'
        results.innerHTML = '<button type="button" disabled>A walk in the woods</button>'
        return layout()
      }

      let latest = 0
      const search = async () => {
        const query = input.value.trim()
        if (!query) return input.focus()
        const request = ++latest
        results.replaceChildren()
        status.textContent = 'Searching...'
        const reply = await host.read({ kind: 'search.v1', query }).catch(() => undefined)
        if (viewSignal.aborted || request !== latest) return
        if (reply?.kind !== 'videos') {
          status.textContent = 'Could not search. Try again.'
          return
        }
        status.textContent = reply.items.length ? '' : 'No videos found.'
        for (const video of reply.items.slice(0, 30)) {
          const button = document.createElement('button')
          button.type = 'button'
          button.dir = 'auto'
          button.textContent = video.title
          button.onclick = async () => {
            status.textContent = ''
            const answer = await host.open({ video: video.ref }).catch(() => undefined)
            if (!viewSignal.aborted && request === latest && answer !== 'requested') {
              status.textContent = 'Could not open video. Try again.'
            }
          }
          results.append(button)
        }
      }
      submit.onclick = () => void search()
      input.onkeydown = event => {
        if (event.key === 'Enter' && !event.isComposing && !event.repeat) void search()
      }
      return layout()
    },
  }
})
