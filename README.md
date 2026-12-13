# FTube

Fast, private YouTube client running in your browser over FKN.

Live app: [ftube.fkn.app](https://ftube.fkn.app) (also available at [youtube.fkn.app](https://youtube.fkn.app))

## Features

- Home, subscriptions, channels, playlists, hashtags, posts, shorts, and live streams
- SABR playback via Shaka Player with multi-audio tracks, stable volume, ambient mode, chapters, transcripts, downloadable subtitles, SponsorBlock segments, and Return YouTube Dislike counts
- Local Watch History, custom channel groups (with optional encrypted FKN account sync), offline VOD/audio MP4 downloads, and encrypted Watch Together rooms with Social names and avatars
- Direct FKN relay / WebVPN / FKN extension egress with no analytics or tracking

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
