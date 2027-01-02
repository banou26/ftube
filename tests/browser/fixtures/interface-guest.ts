import type { Remote } from 'osra'
import type { InterfaceHost, InterfacePlayback, InterfaceSurface, InterfaceView, PlayerCommand } from '../../../src/interfaces/protocol'

import { onConnect } from '@fkn/lib/packages'
import { createDirectory } from './interface-directory'

// A private, self-contained package. Only the host supplies media. Even the test surface has no account API.
const style = document.createElement('style')
style.textContent = `
  html, body { margin: 0; background: transparent; color-scheme: light; overflow: hidden; }
  @media (prefers-color-scheme: dark) { html, body { color-scheme: dark; } }
  * { box-sizing: border-box; }
  main { padding: 56px 16px 16px; font: 16px system-ui; background: #f4f3eb; color: #132524; }
  h1 { font-size: 22px; margin: 0 0 12px; overflow-wrap: anywhere; }
  .screen { position: relative; aspect-ratio: 16 / 9; background: #162624; }
  main[data-mode=player] { background: transparent; }
  main[data-mode=player] .screen { background: transparent; }
  nav { display: flex; flex-wrap: wrap; gap: 8px; padding-top: 12px; align-items: center; }
  nav[hidden] { display: none; }
  select { max-width: 12rem; min-height: 40px; font: inherit; }
  button { padding: 10px 14px; border-radius: 4px; border: none; color: white; background: #184a3c; font: inherit; }
  :is(button, select):focus-visible { outline: 3px solid #ffba17; }
  .notes { position: absolute; top: 6px; right: 6px; }
  output { font-variant-numeric: tabular-nums; }
  main[data-mode=player] :is(h1, nav, section) { color: #132524; background: #f4f3eb; padding: 12px; margin: 0; }
`
document.head.append(style)
document.body.innerHTML = `
  <main>
    <h1>Studio</h1>
    <div class="screen"><button class="notes" type="button">Notes</button></div>
    <nav>
      <button id="toggle" type="button">Play</button>
      <button id="seek" type="button">Go to 1:04</button>
      <output></output>
      <span id="seek-error" role="alert" hidden>Could not seek. Try again.</span>
    </nav>
    <nav id="options" hidden>
      <label>Speed <select id="rate"></select></label>
      <label>Captions <select id="captions"></select></label>
      <label>Quality <select id="quality"></select></label>
    </nav>
    <nav>
      <button id="blank" type="button">Blank page</button>
      <button id="stall" type="button">Busy frame</button>
    </nav>
  </main>
`

const main = document.querySelector('main')!
const studio = [...main.children]
const heading = document.querySelector('h1')!
const screen = document.querySelector<HTMLElement>('.screen')!
const toggle = document.querySelector<HTMLButtonElement>('#toggle')!
const clock = document.querySelector('output')!
const seekError = document.querySelector<HTMLElement>('#seek-error')!
const options = document.querySelector<HTMLElement>('#options')!
const speed = options.querySelector<HTMLSelectElement>('#rate')!
const captions = options.querySelector<HTMLSelectElement>('#captions')!
const quality = options.querySelector<HTMLSelectElement>('#quality')!
const connected = Promise.withResolvers<Remote<InterfaceHost>>()
let view: InterfaceView | undefined
let player: InterfacePlayback
const choices = (field: HTMLSelectElement, value: string, items: [string, string][]) => {
  field.parentElement!.hidden = !items.length
  if (field.options.length !== items.length || items.some(([key, label], i) =>
    field.options[i]?.value !== key || field.options[i]?.text !== label)) {
    field.replaceChildren(...items.map(([key, label]) => new Option(label, key)))
  }
  field.value = value
}
const renderOptions = ({ options: offered, rate }: InterfacePlayback) => {
  options.hidden = !offered
  if (!offered) {
    for (const field of [speed, captions, quality]) field.replaceChildren()
    return
  }
  const { maxRate, captions: { tracks, selected }, quality: tiers } = offered
  const rates = Array.from({ length: Math.round(maxRate * 20) - 4 }, (_, i) => String((5 + i) / 20))
  choices(speed, String(rate), rates.map(value => [value, value + '×']))
  choices(captions, selected ?? '', tracks.length
    ? [['', 'Off'], ...tracks.map(({ ref, label }): [string, string] => [ref, label])] : [])
  choices(quality, String(tiers?.selected), tiers
    ? [['auto', 'Auto'], ...tiers.options.map(({ height, label }): [string, string] => [String(height), label])] : [])
}
const select = async (field: HTMLSelectElement, request: PlayerCommand) => {
  const shown = view
  // The player confirms a selection by publishing its state, even while paused.
  renderOptions(player)
  const host = await connected.promise
  const status = await host.command(request).catch(() => 'unavailable')
  if (view === shown) field.dataset.result = status
}
speed.onchange = () => void select(speed, { player: player.ref, action: 'rate', rate: Number(speed.value) })
captions.onchange = () => void select(captions, { player: player.ref, action: 'caption', track: captions.value || null })
quality.onchange = () => void select(quality, {
  player: player.ref, action: 'quality', height: quality.value === 'auto' ? 'auto' : Number(quality.value),
})
const update = (state: InterfacePlayback) => {
  player = state
  toggle.textContent = state.paused ? 'Play' : 'Pause'
  clock.value = Math.floor(state.seconds) + ' / ' + Math.floor(state.duration)
  renderOptions(state)
}

const place = async (revision: number) => {
  const host = await connected.promise
  if (view?.mode === 'browse') return host.layout({ revision, height: main.offsetHeight, video: null })
  const { x, y, width, height } = screen.getBoundingClientRect()
  return host.layout({ revision, height: main.offsetHeight, video: { x, y, width, height } })
}

new ResizeObserver(() => {
  if (view) void place(view.revision)
}).observe(main)
toggle.onclick = async () => {
  const host = await connected.promise
  toggle.dataset.result = await host.command({ player: player.ref, action: player.paused ? 'play' : 'pause' })
}
document.querySelector<HTMLButtonElement>('#seek')!.onclick = async () => {
  const shown = view
  const ref = player.ref
  const host = await connected.promise
  const status = await host.command({ player: ref, action: 'seek', seconds: 64 }).catch(() => undefined)
  if (shown === view && shown?.mode === 'player') seekError.hidden = status === 'ok'
}
document.querySelector<HTMLButtonElement>('.notes')!.onclick = event => {
  const button = event.currentTarget as HTMLButtonElement
  button.textContent = button.textContent === 'Notes' ? 'Close notes' : 'Notes'
}
document.querySelector<HTMLButtonElement>('#blank')!.onclick = () => document.body.replaceChildren()
document.querySelector<HTMLButtonElement>('#stall')!.onclick = () => {
  const start = performance.now()
  console.info('interface-guest-busy', performance.timeOrigin + start)
  for (let i = 0; i < 400_000_000 && performance.now() < start + 2_100; i++) {}
}

let directory: ReturnType<typeof createDirectory> | undefined
onConnect<InterfaceHost, InterfaceSurface>(info => {
  if (info.protocol !== 'ftube-ui@1') throw new Error('Unknown protocol')
  const manual = document.body.hasAttribute('data-manual')
  return {
    describe: () => ({ protocol: 'ftube-ui@1', access: manual ? ['browse'] : ['playback', 'browse', 'comments', 'watch', 'navigation', 'links', 'home', 'playerOptions'] }),
    async display(next) {
      view = next
      seekError.hidden = true
      main.dataset.mode = next.mode
      if (next.mode === 'browse') {
        directory ??= createDirectory(await connected.promise)
        const page = directory.browse(next)
        if (!page) return -1
        main.replaceChildren(page)
      } else {
        const watch = next.mode === 'player' ? next.watch : undefined
        heading.textContent = watch?.video.title ?? 'Studio'
        main.replaceChildren(...studio)
        if (watch && directory) main.append(directory.watch(watch.video.ref, next.player.ref, watch.comments, next.revision))
        update(next.player)
      }
      if (!await place(next.revision)) return -1
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      return next.revision
    },
    browseReady: manual ? undefined : revision => {
      if (view?.mode === 'browse' && revision === view.revision) directory?.start()
    },
    event(revision, state) {
      if (view?.revision === revision) update(state)
    },
    ping: () => true,
  }
}, connection => connected.resolve(connection.remote))
