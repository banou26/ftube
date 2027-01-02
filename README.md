# FTube

Fast, private and customizable YouTube client.

Open it at **[ftube.fkn.app](https://ftube.fkn.app)**. There is nothing to install.

<p>
  <img src="store/watch.webp" width="76%" alt="A video in FTube on a computer">
  <img src="store/subscriptions.webp" width="22%" alt="The newest videos of the channels you follow, on a phone">
</p>

## What it does

- **Follow channels without a Google account.** Their new videos, streams and Shorts are in one list. Sort the channels into groups, or bring your subscriptions along from YouTube.
- **Make it yours.** Choose what Home shows, move the buttons of the player, change the colors, hide Shorts.
- **Watch with friends.** Send them a link, and everybody sees the same moment of the video, with a chat beside it.
- **Skip what you did not come for.** Parts with a sponsor are skipped, and better titles and thumbnails can take the place of clickbait.
- **Keep it for later.** Save a video on your device for when you are offline. Your history and playlists stay in your browser, and with an FKN account they are on your other devices too, encrypted.

## What it doesn't do

- **It doesn't replace YouTube.** The videos still come from there, and what YouTube takes down is gone here too. The [privacy page](https://ftube.fkn.app/privacy) says who gets to see what.
- **It can't promise to work every day.** When YouTube changes something, FTube can break until it is repaired.

FTube is not affiliated with YouTube or Google.

AI wrote most of the code. I decide what it does.

## Find something to watch

- On Home, open **Personalized feed** to add interests, filter by a channel group, or exclude a keyword or creator. Suggestions become interests when you accept them. **Hide Shorts on Home** leaves the Shorts page available.
- Open **Shorts** to browse portrait tiles by topic. Pick a clip or choose **Play Shorts** to start the regular feed. Left and Right seek five seconds. Up and Down change clips. Shorts loop until you turn on **Auto-advance Shorts**.
- Search supports inclusive upload dates and lengths under a minute. On a channel, search covers videos, posts and playlists. Results depend on the pages YouTube makes available.
- In a playlist, search or sort before selecting videos. Select all applies to the entries shown. Undo tries to put removed entries back in their original positions. On History, **Rewind** counts distinct videos, watch days and known creators for a year using the history you load.

## Watch and discuss

- In **Subtitles**, choose **Second language** to read two languages together. On a Short, open **More > Captions**. You can also save the pair in **Settings > Subtitles**. If a video lacks captions in the second language, FTube asks YouTube for a translation.
- Pick **Quality** on the player bar. Fullscreen suggestions offer numbered topics from the video's related filters. When those are missing, choose a public topic such as Technology or Music. Changing the topic leaves the current video playing.
- **Watch later** saves the current video. To clear reminders automatically, turn on **Remove fully watched videos from Watch later** in **Playback and performance**. Automatic removal starts off.
- Choose **Default comment tab** in **General > Comments**. On phones, open the comments button to read the discussion.
- Channel bells keep YouTube's notification level separate from local inbox filters for videos, livestreams and posts. Alerts that cannot be classified stay visible.

## Save audio

In **Download > Audio**, choose WebM or M4A to save an original stream. Browsers with audio decoding support also offer MP3 (192 kbps) and WAV (16-bit PCM). Set start and end times for a clip. Conversion runs on your device. WAV uses about 11 MB per minute.

Audio conversion uses [Mediabunny](https://mediabunny.dev/) and the [LAME MP3 encoder](https://lame.sourceforge.io/). Both builds include their [licenses and source links](https://ftube.fkn.app/audio-licenses.txt).

## Customize the player

Open **Edit layout** from the player's gear menu, or go to **Settings > Customization > Player > Edit player layout**. Drag a control to the left, center or right of the bar. Drag it back into the palette to remove it. On a touchscreen or keyboard, select the control to choose its position, reorder it or remove it.

**New profile** copies your current setup. Name it, arrange the controls and choose **Save**. **Cancel** discards the draft. Once you have more than one profile, switch between them in the gear menu or beside the player preview. If you hide the gear, the editor is still available in Settings.

Each profile remembers the toolbar, gear menu, seek markers, SponsorBlock colors and actions, repeat button behavior, fullscreen actions and frame generation. The original setup remains available as **Default**. **Reset bar** changes only the toolbar in the draft.

## SponsorBlock

Open **SponsorBlock segment types** in Playback and performance or under Player customization. Pick a color and choose **Auto skip**, **Prompt to skip**, **Show on timeline** or **Ignore** for each type. Only sponsors are skipped by default. Hover or scrub over a marker to see its type. Turn off **Skip sponsors** in Playback and performance to stop all segment lookups.

## DeArrow

Enable **Use DeArrow** in Feed settings or General > Feeds. When a community alternative is available, the arrows beside a card’s menu switch that video between its original and replacement title and thumbnail. That choice follows the video across cards and Watch for the current session. Playback and performance lets you choose whether to replace titles, thumbnails or both.

## Privacy

FTube runs in your browser. Sign in to FKN and unlock storage to sync encrypted settings, background images, channel groups, followed channels, and what you watch and the playlists you make while signed out of YouTube across devices. Signing out restores this browser's previous preferences. Downloads stay on this device. See the [privacy policy](https://ftube.fkn.app/privacy).

## For developers

- Home, subscriptions, channels, playlists, hashtags, posts, shorts, and live streams
- SABR playback via Shaka Player with multi-audio tracks, stable volume, ambient mode, chapters, transcripts, downloadable subtitles, SponsorBlock segments, and Return YouTube Dislike counts
- A customizable player bar with saved profiles, adjustable control positions and optional jump buttons
- Watch history, playlists, Watch later and channels to follow without a YouTube account, and custom channel groups (all with optional encrypted FKN account sync), offline video and audio downloads, and encrypted Watch Together rooms with Social names and avatars
- Direct FKN relay / WebVPN / FKN extension egress with no analytics or tracking

### Embedded previews

Use `https://ftube.fkn.app/embed/VIDEO_ID?preferHighQuality=1` for a preview that can switch to a sharper picture sooner.
With `ftube-embed@1`, set `preferHighQuality: true` in `initial` or in the options for each `remote.open()`.

This option keeps quality on Auto. When measured download speed and the playback buffer allow it, the player can replace
queued low-resolution video once per load. This can use more data. Manual quality takes precedence until you return to Auto.
Leave the option out for normal buffering.

### Experimental interface packages

Development builds include an early interface host. Set `VITE_FTUBE_UI=1` at build time to include it in a test build of the website or the FKN app. Ordinary releases leave it off.

**Building an interface?** Run `npm run build:interface` to create the [author SDK](sdk/README.md) and a working [Search example](examples/interface/index.ts). The build installs the SDK tarball in a clean project, checks its types and bundles the example as a separate FKN package. Find the tarball and the example under `build-interface/`. Both are private development artifacts. No registry release is required to run the browser test.

1. Open **Settings → Appearance → Add interface**. Choose a package in FKN. Installing it leaves FTube in control.
2. **Preview interface** shows a sample timeline. Press the orange slit at the upper left to return.
3. With the player closed, choose **Browse videos** in the preview to allow signed-out browsing. Home recommendations, public comments and browser history are separate choices, all off by default. Allowing history puts searches, topics and channels in the address bar. Back and Forward can then restore pages inside the interface. Opening a video or timestamp still requires a press in FTube. By default, this ends the grant and opens the normal Watch page.
4. For a compatible interface and a regular video with an empty queue, check **Use this interface for playback** to keep browsing access and let the package control that video. The upper-left slit returns to built-in Watch without restarting playback. Back stops the video and restores the package's previous page. Forward opens built-in Watch.
5. To control a video already playing, open **More → Appearance → Preview interface** on a regular video and choose **Use for this video**. FTube asks separately before sharing position, duration, speed, pause and mute state or allowing play, pause and seek. Leaving the video ends playback access. A fresh page always uses FTube.
6. To keep your place, middle-click a video, channel or timestamp in the sample interface. Check the address in FTube and press **Open in new tab**. Inside FKN, confirm the same address when FKN asks. The new tab opens built-in FTube.

The [experimental contract](src/interfaces/protocol.ts) uses `@fkn/lib/packages` and osra. A package calls `onConnect` at startup and declares `fkn`, `fkn-type:plugin`, `fkn-plugin:ftube-ui` and `fkn-extra:ftube-ui@1` as npm keywords. FTube checks the selected install, mounts an isolated iframe, then calls `describe` and `display`. Place the video in a transparent rectangle below the reserved inset and acknowledge the same revision after drawing. The host owns the video and scroll container. Send fresh bounds when the layout changes. See the [private test interface](tests/browser/fixtures/interface-guest.ts) for a minimal example.

Declare `playback`, `browse` or both in `describe().access`. Include each access name once. Add `comments` to request conversation reads alongside `browse`. During browsing, report `video: null` in the layout. If the interface loads on demand, it can wait for the viewer to click Search. For automatic loading, implement `browseReady(revision)` and start the read there after FTube has accepted the display. A fresh anonymous client makes public requests. The package receives only projected fields. Blocked channels, keywords and Hide Shorts still apply. Public browsing never consults local watch history to filter or order results.

The guest receives an osra `Remote<InterfaceHost>`. Await host calls and send plain objects with exactly the documented keys. Copy the picture's `x`, `y`, `width` and `height` into a plain object. Keep it inside the page, below `view.inset`, at least 96 by 54 CSS pixels. Report a page height from 48 to 8192 CSS pixels. Use finite pages for long lists. Limit player commands to 20 per second.

Return from `describe` within four seconds and `display` within six. Await a successful `host.layout` before acknowledging the revision. Answer `ping` with `true`. Finish `ping`, `event` and `browseReady` within five seconds. A read can take up to 15 seconds, so start it without holding the callback open and discard results for a superseded view.

To offer a personal Home, declare `home` alongside `browse`. Signed-in viewers can check **Read my Home recommendations** for this visit. Only when the current browse view includes `home: true` may you ask for `host.read({ kind: 'home.v1' })`. It returns the same video cards as public browsing, selected and ordered for that viewer. FTube applies their Home filters and omits account details, progress, private lists and action tokens. Use the returned `next` handle with `more.v1`. Keep recommendations in memory only for this grant. Use public `explore.v1` when access is declined, the list is empty or the read fails. Search, channel pages, video details and comments stay signed out. Returning to FTube or changing accounts ends the grant.

The [directory fixture](tests/browser/fixtures/interface-directory.ts) demonstrates the named operations. For example, inside a granted interface

```ts
const results = await host.read({ kind: 'search.v1', query: 'architecture' })
if (results.kind === 'videos' && results.items[0]) {
  const first = results.items[0]
  const details = await host.read({ kind: 'video.v1', video: first.ref })
  if (details.kind === 'video' && details.comments) {
    const discussion = await host.read({ kind: 'comments.v1', video: first.ref })
  }
}
```

Use a card's `url` for copying and `host.open({ video: card.ref, seconds: 64 })` to request playback. Only FTube can confirm and navigate. Each `next` reference works once with `more.v1`. Pages contain at most 30 items. Read up to four pages concurrently, with a budget of 30 requests per 10 seconds. A stale reference requires a fresh read.

For new tabs, declare `links` alongside `browse`. Render a normal anchor with the returned `url` so the viewer can copy it. Handle ordinary activation inside the interface. For modified clicks and middle-button `auxclick`, prevent the default action and call `await host.openLink({ revision: view.revision, ref, disposition: 'new-tab' })`. Pass the video or channel reference, or the timestamp run's own `ref` to keep its exact start, including zero. Use the current display revision even on restored pages. The result `'requested'` means FTube is asking the viewer. On `'denied'`, leave the current page in place.

To support browser history, declare `navigation` with `browse`. Check for `view.navigation` on the current browse display. If present, a successful initial Home, search, topic, channel or video details read supplies a one-use `route`. Keep the current page mounted until `await host.navigate({ revision: view.revision, route })` returns `'ok'`. Then draw the result and remember its page state under that key. Additional pages and comments belong to the same entry. FTube sets the address and remembers the scroll position. Details retain the list's URL so a reload cannot start playback.

When `display` supplies `navigation.entry`, restore that page, report its layout and acknowledge the new revision before making further reads. Avoid pushing a second entry. Keep up to 24 pages in memory for this visit. A new navigation invalidates unused routes, and FTube accepts at most 12 new entries per 10 seconds. If a page is no longer available, decline the display to return to built-in FTube. Never use browser history to resume a grant on a new connection.

For playback within the same frame, add `watch` alongside `browse` and `playback`. After the viewer opts in, `display` receives a player view with `watch.video` set to the selected public card. Keep the previous page for Back. The player has a fresh reference. Use it for `host.command`, including a seek within this video. Public reads remain available after acknowledgement, including comment paging if granted. FTube declines another `open` during playback. On Back, FTube sends a new browse revision and calls `browseReady` again if you implement it. Discard old player references and ignore replies to earlier revisions.

To draw speed, caption and quality menus, add `playerOptions` alongside `playback`. FTube asks separately for each video. Show the menus only when the player snapshot contains `options`. The [SDK guide](sdk/README.md#player-options) covers available choices and commands. Returning keeps the current video and its choices. These commands leave tab and saved preferences unchanged.

Run `npm run test:browser -- interface-host.spec.ts` to try the private fixture without publishing a package or using an account. These tests use a local catalogue and generated video with a real package connection. Home is the only personal feed available. Account actions and custom startup defaults remain outside this experiment.

### Development

Requires Node.js 24 and npm.

```sh
npm ci --legacy-peer-deps
npm run dev
```

Checks and builds:

```sh
npm run type-check
npm test
npm run lint
npm run build:interface
npm run build
npm run build:npm
```

`npm run build` outputs the Cloudflare Pages site into `build/`. `npm run build:npm` outputs the FKN sandbox package into `dist/`.

A push to `main` that raises the version publishes it to npm (`publish-lib.yml`). Every push to `main` also signs the package and puts it on `ftube.fkn.app` (`publish-site.yml`), so FTube inside FKN is as new as the site. `functions/packages.ts` serves it from the R2 bucket `ftube-packages`, bound to the Pages project as `PACKAGES`.

The glow around a video takes its layout and its blending at the edges from the [`@banou/media-player/ambient` entry](https://github.com/banou26/media-player#ambient-lighting-for-other-players). `src/player/ambient-video.ts` paints the colors, on canvases that are never read back. FTube controls Watch and Shorts placement, scroll behavior, settings and previews. Run `npm run test:browser -- ambient` for the browser checks.

### Store artwork

```sh
npm run build && npm run store-art
```

Generates `public/favicon.svg`, `public/favicon.ico` and `public/icons/*.png` from the icon in `src/theme/app-icon.ts`, and the `store/*.webp` listing assets with the phone's picture at the top of this page, using headless Chromium and `ffmpeg`. `--only icons` needs no build, and `--only subscriptions` or another picture's name makes that one alone.
