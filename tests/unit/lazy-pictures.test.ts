/// <reference types="vite/client" />
import { describe, expect, it } from 'vite-plus/test'

// Read as raw text through vite, since vite.config.ts shims node:fs to an empty module under vp test.
const sources = import.meta.glob('../../src/**/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

const pictures = Object.entries(sources).flatMap(([path, source]) =>
  [...source.matchAll(/<img\b[\s\S]*?\/>/g)].map(([tag], index) => ({ at: `${path.replace('../../', '')}, picture ${index + 1}`, tag })))

const isLate = (tag: string) => /\ssrc(?:Set)?=[\s\S]*\sloading='lazy'/.test(tag)

describe('lazy pictures', () => {
  // Preact sets attributes in the order they are written. Safari loads a picture as soon as it has an address, so
  // one marked lazy after that loads with the page however far down it is (20 of 20, WebKit 26.5, 2026-12-22).
  it('say they are lazy before their address', () => {
    expect(pictures.filter(({ tag }) => isLate(tag)).map(({ at }) => at)).toEqual([])
    expect(pictures.filter(({ tag }) => tag.includes("loading='lazy'")).length).toBeGreaterThan(30)
  })

  it('are told apart from late ones by any address and past a typed handler', () => {
    expect(isLate("<img src={avatar} alt='' loading='lazy' />")).toBe(true)
    expect(isLate("<img sizes='10rem' srcSet={set} loading='lazy' src={src} />")).toBe(true)
    expect(isLate("<img src={still} onLoad={(event: TargetedEvent<HTMLImageElement>) => keep(event)} loading='lazy' />")).toBe(true)
    expect(isLate("<img loading='lazy' srcSet={set} src={src} />")).toBe(false)
  })
})
