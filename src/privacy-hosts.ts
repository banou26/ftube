/** A server the browser reaches itself, not through FKN, so it sees the viewer's IP address. */
export type DirectHost = { domain: string, what: string }

/**
 * Every server the browser reaches itself, as the privacy page lists them. A domain covers its subdomains, since
 * YouTube's answers pick the exact server (`i.ytimg.com`, `i4.ytimg.com`). tests/unit/privacy-hosts.test.ts holds it
 * to the code's own urls and to real YouTube answers, tests/browser/privacy.spec.ts to what the page shows.
 */
export const DIRECT_HOSTS: readonly DirectHost[] = [
  {
    domain: 'www.youtube.com',
    what: 'YouTube\'s API while FTube is not signed in to YouTube, with your searches, what you open and your YouTube visitor ID; and signed in or out, captions, and the titles and descriptions of videos in your browser\'s language when it is not English',
  },
  { domain: 'www.youtube-nocookie.com', what: 'YouTube\'s embedded player when you choose Play with YouTube' },
  { domain: 'googlevideo.com', what: 'Video and audio for Play with YouTube' },
  { domain: 'jnn-pa.googleapis.com', what: 'Google services that Play with YouTube may contact' },
  { domain: 'www.google.com', what: 'Google services that Play with YouTube may contact' },
  { domain: 'ytimg.com', what: 'Video thumbnails and preview frames' },
  { domain: 'ggpht.com', what: 'Channel pictures, post images and channel emoji' },
  { domain: 'googleusercontent.com', what: 'Channel pictures, banners and song covers' },
  { domain: 'gstatic.com', what: 'Fonts and other resources for Play with YouTube, live chat emoji, the pictures of the products in a channel\'s store and the photos in search suggestions and of the people a video mentions' },
  { domain: 'returnyoutubedislikeapi.com', what: 'Dislike counts, and comments when YouTube comments are turned off, from Return YouTube Dislike, which gets the ID of each video you open' },
  {
    domain: 'ajay.app',
    what: 'Selected SponsorBlock segment types and DeArrow crowdsourced titles and thumbnail timestamps, asked for with the first 4 characters of a hash of the video\'s ID (which about 150 videos share), plus the video ID and timestamp to dearrow-thumb.ajay.app when DeArrow thumbnails are on and a replacement thumbnail exists',
  },
]

/** FKN's own servers: the broker, relay, WebVPN and storage.fkn.app under fkn.app, and the render proxy page on sdbx.app that BotGuard and the signed-in session run in. */
export const FKN_DOMAINS: readonly string[] = ['fkn.app', 'sdbx.app']
