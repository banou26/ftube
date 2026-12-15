# FTube

Fast, private YouTube client running in your browser over FKN.

Live app: [ftube.fkn.app](https://ftube.fkn.app) (also available at [youtube.fkn.app](https://youtube.fkn.app))

## Features

- Home, subscriptions, channels, playlists, hashtags, posts, shorts, and live streams
- SABR playback via Shaka Player with multi-audio tracks, stable volume, ambient mode, chapters, transcripts, downloadable subtitles, SponsorBlock segments, and Return YouTube Dislike counts
- A customizable player bar with saved profiles, adjustable control positions and optional jump buttons
- Local Watch History, custom channel groups (with optional encrypted FKN account sync), offline VOD/audio MP4 downloads, and encrypted Watch Together rooms with Social names and avatars
- Direct FKN relay / WebVPN / FKN extension egress with no analytics or tracking

## Customize the player

Open **Edit layout** from the player's gear menu, or go to **Settings > Customization > Player > Edit player layout**. Drag a control to the left, center or right of the bar. Drag it back into the palette to remove it. On a touchscreen or keyboard, select the control to choose its position, reorder it or remove it.

**New profile** copies your current setup. Name it, arrange the controls and choose **Save**. **Cancel** discards the draft. Once you have more than one profile, switch between them in the gear menu or beside the player preview. If you hide the gear, the editor is still available in Settings.

Each profile remembers the toolbar, gear menu, seek markers, SponsorBlock colors and actions, repeat button behavior, fullscreen actions and frame generation. The original setup remains available as **Default**. **Reset bar** changes only the toolbar in the draft.

## SponsorBlock

Open **SponsorBlock segment types** in Playback and performance or under Player customization. Pick a color and choose **Auto skip**, **Prompt to skip**, **Show on timeline** or **Ignore** for each type. Only sponsors are skipped by default. Hover or scrub over a marker to see its type. Turn off **Skip sponsors** in Playback and performance to stop all segment lookups.

## DeArrow

Enable **Use DeArrow** in Feed settings or General > Feeds. When a community alternative is available, the arrows beside a card’s menu switch that video between its original and replacement title and thumbnail. That choice follows the video across cards and Watch for the current session. Playback and performance lets you choose whether to replace titles, thumbnails or both.

## Development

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
npm run build
npm run build:npm
```

`npm run build` outputs the Cloudflare Pages site into `build/`. `npm run build:npm` outputs the FKN sandbox package into `dist/`.

Ambient rendering comes from the [`@banou/media-player/ambient` entry](https://github.com/banou26/media-player#ambient-lighting-for-other-players). FTube controls Watch and Shorts placement, scroll behavior, settings and previews. Run `npm run test:browser -- ambient` for the browser checks.

## Store artwork

```sh
npm run build && npm run store-art
```

Generates `public/icons/*`, `public/favicon.ico`, and the `store/*.webp` listing assets using headless Chromium and `ffmpeg`.

## Privacy

FTube runs in your browser. Sign in to FKN and unlock storage to sync encrypted settings and channel groups across devices. Settings > Privacy shows sync status. Signing out restores this browser's previous preferences. Watch history, downloads and uploaded background images stay on this device. See the [privacy policy](https://ftube.fkn.app/privacy).
