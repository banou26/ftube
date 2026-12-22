// What FTube's party sent before it took the shared library, which a tab opened before that still speaks and hears.
// It goes in two releases: `write` once every open tab reads the library's frames, `read` one release later (APP-2030).

const parse = (text: string): Record<string, unknown> | undefined => {
  try {
    const value: unknown = JSON.parse(text)
    return value && typeof value === 'object' ? value as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}

/** A frame of the library as an old tab knows it, where it knows one. The library's own fields beside it do not disturb it. */
export const write = (text: string): string => {
  const frame = parse(text)
  if (frame?.wt !== 1) return text
  if (frame.t === 'pong') return JSON.stringify({ ...frame, host: frame.leader })
  if (frame.t !== 'f') return text
  if (frame.f === 'chat') return JSON.stringify({ t: 'chat', text: frame.d })
  // `null` asks where the leader is. An old host tells that by itself.
  return frame.f === 'follow' && frame.d ? JSON.stringify(frame.d) : text
}

/** What an old tab sent, as the library's frame. */
export const read = (text: string): string => {
  const frame = parse(text)
  if (!frame || 'wt' in frame) return text
  switch (frame.t) {
    case 'nav':
    case 'playback':
    case 'state':
      return JSON.stringify({ wt: 1, t: 'f', f: 'follow', d: frame })
    case 'chat':
      return JSON.stringify({ wt: 1, t: 'f', f: 'chat', d: frame.text })
    case 'pong':
      return JSON.stringify({ wt: 1, ...frame, leader: frame.host })
    case 'name':
    case 'ping':
    case 'social':
      return JSON.stringify({ wt: 1, ...frame })
    default:
      return text
  }
}
