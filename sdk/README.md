# FTube interface SDK

Build an FKN package that draws FTube's pages and controls. The viewer keeps FTube's player, confirmation dialogs and upper-left Return button. This experimental SDK targets `ftube-ui@1`. Only development and opt-in builds of FTube offer the picker.

Use Node 24 or later. From an [FTube checkout](https://github.com/banou26/ftube), run `npm ci` and `npm run build:interface`. The command makes a local tarball, installs it in a clean project and builds the [Search example](https://github.com/banou26/ftube/tree/main/examples/interface). It publishes nothing.

In your own project install the archive with its peer dependency, for example

```sh
npm install @fkn/lib@0.9.124 ../ftube/build-interface/banou-ftube-ui-0.0.0.tgz
```

## First screen

Call `registerInterface` once when the entry module loads. FKN starts the package in an iframe. The factory gets a fresh client and an abort signal for each connection. A second signal covers just one display, including any work started from it.

```ts
import { registerInterface } from '@banou/ftube-ui'

registerInterface(['browse'], ({ host, signal }) => {
  const main = document.createElement('main')
  document.body.replaceChildren(main)
  document.body.style.margin = '0'
  signal.addEventListener('abort', () => main.remove(), { once: true })

  return {
    display(view, retired) {
      document.documentElement.dir = view.direction
      main.style.paddingTop = view.inset + 'px'
      const button = document.createElement('button')
      button.textContent = 'Show a video'
      button.disabled = view.mode !== 'browse'
      button.onclick = async () => {
        button.disabled = true
        const reply = await host.read({ kind: 'explore.v1', topic: 'Technology' }).catch(() => undefined)
        if (retired.aborted) return
        const video = reply?.kind === 'videos' && reply.items[0]
        if (video) await host.open({ video: video.ref }).catch(() => {})
        button.disabled = false
      }
      main.replaceChildren(button)
      return { height: main.offsetHeight, video: null }
    },
  }
})
```

This example asks FTube to confirm a video. For a complete search screen with keyboard input, errors and resizing, use [the sample source](https://github.com/banou26/ftube/blob/main/examples/interface/index.ts). It starts with a disabled sample. After approval, a search goes to the host and each result button opens the corresponding reference.

## Package and test

Bundle the entry and its dependencies together as browser ESM. Follow [FKN's package guide](https://docs.fkn.dev/recipes/build-a-package/) and point `main` at the bundled script. Use the following fields for discovery.

```json
{
  "type": "module",
  "main": "index.js",
  "keywords": ["fkn", "fkn-type:plugin", "fkn-plugin:ftube-ui", "fkn-extra:ftube-ui@1"],
  "fkn": { "protocols": ["ftube-ui@1"] }
}
```

For a signed plugin or an explicit [embed policy](https://docs.fkn.dev/publishing/#the-packagejson-fkn-field), allow the FTube app identity in [its manifest](https://github.com/banou26/ftube/blob/main/package.json) and `https://ftube.fkn.app`. A mounted caller supplies its own routing information. A matching protocol alone proves no identity.

Run `npm run test:browser -- interface-host.spec.ts -g 'packed SDK example'` in FTube. The test creates a disposable package connection and a synthetic public catalogue. It checks Preview, consent, Search, resizing, video confirmation and Return during a pending read. The example is private and will not appear in the public picker. For a published plugin choose **Settings → Appearance → Add interface** in an opt-in build. FTube pins an installed npm version. Preview and every fresh launch begin without grants.

## Display and playback

- The SDK handles the handshake, liveness checks and layout acknowledgement. Return bounds after drawing, within six seconds. Reserve the top left for FTube's Return button. Measure the full content in CSS pixels, independently of the iframe's current height. Use finite pages between 48 and 8192 pixels high.
- Return `video: null` while browsing. For playback, leave a transparent window with a minimum width of 96 and height of 54. Pass its `getBoundingClientRect()` as `video`. The SDK copies the four required numbers. Keep the picture below `view.inset` and inside the page. FTube owns the media and the common scroller.
- When size changes after display, call `await host.layout({ revision: view.revision, height, video })` with `video: null` or a plain `{ x, y, width, height }` record. A hidden tab can defer the update and return `false`. Disconnect observers on the display signal.
- Begin a read from a user action or `browseReady(view, retired)` after FTube accepts the display. Allow callbacks to return promptly. A read can take fifteen seconds and a callback has five. Check `retired.aborted` before using a reply. For overlapping searches in the same view, keep a request counter too.
- The first playback snapshot arrives in `display`. Implement `playback(state, retired)` to receive later updates for that player. Use `await host.command({ player: state.ref, action: 'seek', seconds: 64 })`, `play` or `pause`. The host accepts up to 20 commands per second. Start commands only from a live, approved player.
- Clean up on the connection signal. The function returned by `registerInterface` also stops the registration and aborts the current display. FTube can remove the iframe immediately. Never rely on a final call to save data or restore the player.

## Player options

Declare `playerOptions` with `playback`. FTube offers an unchecked choice for each video. Without approval the player snapshot omits `options` and the extra commands return `denied`. Show only the choices in the current snapshot, both on first display and when `playback` sends an update. A change can arrive while paused.

Use the current player reference on each user action. For example, when a viewer chooses a source track, send its temporary reference.

```ts
import type { InterfaceClient, InterfacePlayback } from '@banou/ftube-ui'

function chooseTrack(host: InterfaceClient, state: InterfacePlayback, index: number) {
  const track = state.options?.captions.tracks[index]
  if (track) return host.command({ player: state.ref, action: 'caption', track: track.ref })
}
```

| Menu | Snapshot fields under `options` | Command alongside `player: state.ref` |
| --- | --- | --- |
| Speed | From 0.25 to `maxRate` in steps of 0.05. The current speed is `state.rate`. | `{ action: 'rate', rate: 1.5 }` |
| Captions | `captions.tracks` holds labels and references. `captions.selected` identifies the current source, including the source of a translation, or is `null`. | `{ action: 'caption', track: ref }` or `track: null` to turn captions off |
| Quality | When available, `quality.options` holds labels and heights. `quality.selected` is a height or `'auto'`. | `{ action: 'quality', height: 720 }` or `height: 'auto'` |

An `ok` result accepts the request. Wait for player updates to reflect the selection. A track can fail to load. The host renders subtitles, chooses the stream and can lower the quality if playback stalls. A package cannot switch from a device copy or audio-only playback to streaming video. Return keeps the current player's choices. The commands leave future defaults, channel speeds and tab preferences alone. Drop old track references whenever the tracks or player change.

## Choose the minimum access

| Name | What the viewer can allow |
| --- | --- |
| `browse` | Public Explore, Search, channels and video details, including one-use next pages. The host confirms opening a video. |
| `home` | With `browse` and separate consent, filtered personal recommendations. Request `home.v1` only when the browse view includes `home: true`. Fall back to public Explore if unavailable. |
| `comments` | With `browse`, read a discussion when the viewer allows it and the latest details for that reference include `comments: true`. |
| `playback` | Control one approved video. Preview shows only sample playback. |
| `playerOptions` | With `playback` and separate approval, read and change speed, source captions and quality for that video. |
| `watch` | With `browse` and `playback`, keep the interface open for an approved recording. Restore its previous page on Back. |
| `navigation` | With `browse` and separate consent, commit an offered route. Save the page in memory under its key and restore it when `view.navigation.entry` is present. |
| `links` | With `browse`, request a new tab for a host-issued reference. FTube shows the address and waits for a press. |

Treat recommendations as personal. Keep them in memory only for the grant. Never request credentials in the plugin. Host calls are asynchronous. A read can return `denied`, `stale`, `busy`, `invalid` or `unavailable` and the connection can close mid-call. Retry a consumed continuation from the original request. An `open` result of `requested` means the host is asking the viewer.

Import `@banou/ftube-ui/protocol` for the raw protocol and its types without the registration helper. See [FTube's operation examples](https://github.com/banou26/ftube#experimental-interface-packages) for timestamp links, routes and request limits. The available operations are a subset of FTube's built-in features.
