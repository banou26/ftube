// What FTube sent in a party until December 26, 2026, as a tab opened before still does. It goes with a later release (APP-2030).

const parse = (text: string): Record<string, unknown> | undefined => {
  try {
    const value: unknown = JSON.parse(text)
    return value && typeof value === 'object' ? value as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}

/** What such a tab sent, as the shared library's frame. */
export const read = (text: string): string => {
  const frame = parse(text)
  switch (frame && !('wt' in frame) && frame.t) {
    case 'nav':
    case 'playback':
    case 'state':
      return JSON.stringify({ wt: 1, t: 'f', f: 'follow', d: frame })
    case 'chat':
      return JSON.stringify({ wt: 1, t: 'f', f: 'chat', d: frame!.text })
    default:
      return text
  }
}
