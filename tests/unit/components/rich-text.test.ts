import { describe, expect, it, vi } from 'vite-plus/test'

type Element = { type: unknown, props: Record<string, unknown> }

const Link = () => null
const element = (type: unknown, props: Record<string, unknown>): Element => ({ type, props })

// wouter and emotion pull in `react` only aliased in the app build
vi.mock('wouter', () => ({ Link }))
vi.mock('@emotion/react', () => ({ css: () => undefined }))
vi.mock('@emotion/react/jsx-runtime', () => ({ jsx: element, jsxs: element }))
vi.mock('@emotion/react/jsx-dev-runtime', () => ({ jsxDEV: element }))

const { OutLink } = await import('../../../src/components/out-link')
const { browseHrefFor, hashtagHrefFor, RichText } = await import('../../../src/components/rich-text')

describe('hashtagHrefFor', () => {
  it('normalizes hashtags with or without # to lowercase /hashtag/<tag> routes', () => {
    expect(hashtagHrefFor('#asmr')).toBe('/hashtag/asmr')
    expect(hashtagHrefFor('  #RickAstley  ')).toBe('/hashtag/rickastley')
    expect(hashtagHrefFor('アニメ')).toBe('/hashtag/%E3%82%A2%E3%83%8B%E3%83%A1')
    expect(hashtagHrefFor('#')).toBeUndefined()
    expect(hashtagHrefFor('   ')).toBeUndefined()
  })
})

describe('a link in a text (APP-2303)', () => {
  const drawn = (runs: Parameters<typeof RichText>[0]['runs']) =>
    (RichText({ runs, videoId: 'playing' }) as unknown as { props: { children: Element[] } }).props.children
      .map(child => child.type === OutLink ? OutLink(child.props as Parameters<typeof OutLink>[0]) as unknown as Element : child)

  it('opens the page of this app where it has one, also from a path alone, and else its website in a tab of its own', () => {
    const [playlist, name, terms, shop] = drawn([
      { text: 'All parts', url: 'https://www.youtube.com/playlist?list=PL1' },
      { text: '@second', url: '/@second' },
      { text: 'Terms', url: '/t/terms' },
      { text: 'Shop', url: 'https://shop.example/' },
    ])
    expect(playlist).toMatchObject({ type: Link, props: { href: '/playlist?list=PL1', children: 'All parts' } })
    expect(name).toMatchObject({ type: Link, props: { href: '/@second' } })
    expect(playlist!.props).not.toHaveProperty('target')
    expect(terms).toMatchObject({ type: 'a', props: { href: 'https://www.youtube.com/t/terms', target: '_blank' } })
    expect(shop).toMatchObject({ type: 'a', props: { href: 'https://shop.example/', target: '_blank', rel: 'noreferrer noopener' } })
  })

  it('draws bold words bold, and a link that YouTube marks bold as every other', () => {
    const [words, plain, time] = drawn([{ text: 'free real estate', bold: true }, { text: ' at ' }, { text: '1:23', bold: true, videoId: 'other', startSeconds: 83 }])
    expect(words).toMatchObject({ type: 'b', props: { children: 'free real estate' } })
    expect(plain).toMatchObject({ type: 'span' })
    expect(time).toMatchObject({ type: Link, props: { children: { props: { children: '1:23' } } } })
  })

  it('keeps the time of a link to another video', () => {
    const [other, plain] = drawn([{ text: '1:23', videoId: 'other', startSeconds: 83 }, { text: 'Part 2', videoId: 'other' }])
    expect(other).toMatchObject({ type: Link, props: { href: '/watch?v=other&t=83' } })
    expect(plain).toMatchObject({ type: Link, props: { href: '/watch?v=other' } })
  })

  it('keeps an explicit zero and the target video in timestamp links', () => {
    const [start, time] = drawn([
      { text: '0:00', videoId: 'playing', startSeconds: 0 },
      { text: '1:04', videoId: 'xVa3FD9c938', startSeconds: 64 },
    ])
    expect(start).toMatchObject({ type: Link, props: { href: '/watch?v=playing&t=0' } })
    expect(time).toMatchObject({ type: Link, props: { href: '/watch?v=xVa3FD9c938&t=64' } })
  })
})

describe('browseHrefFor', () => {
  it('routes hashtag browse ids to /hashtag/<tag> instead of /channel/FEhashtag or search', () => {
    expect(browseHrefFor('FEhashtag', '#nevergonnagiveyouup')).toBe('/hashtag/nevergonnagiveyouup')
    expect(browseHrefFor('FEhashtag', '  #RickAstley  ')).toBe('/hashtag/rickastley')
  })

  it('drops invalid or non-channel FE browse ids instead of linking to broken channel pages', () => {
    expect(browseHrefFor('FEhashtag', '#')).toBeUndefined()
    expect(browseHrefFor('FEhashtag', 'plain')).toBeUndefined()
    expect(browseHrefFor('FEexplore', 'Explore')).toBeUndefined()
  })

  it('routes playlist VL browse ids and channel UC browse ids', () => {
    expect(browseHrefFor('VLPL123', 'My list')).toBe('/playlist?list=PL123')
    expect(browseHrefFor('VL', 'My list')).toBeUndefined()
    expect(browseHrefFor('UCuAXFkgsw1L7xaCfnd5JJOw', 'Rick Astley')).toBe('/channel/UCuAXFkgsw1L7xaCfnd5JJOw')
  })

  it('renders a Link to /hashtag/<tag> for FEhashtag runs and plain span for dropped FE runs', () => {
    const rendered = RichText({
      runs: [
        { text: '#rock', browseId: 'FEhashtag' },
        { text: 'Explore', browseId: 'FEexplore' },
      ],
    }) as unknown as { props: { children: Element[] } }
    expect(rendered.props.children[0]).toMatchObject({ type: Link, props: { href: '/hashtag/rock', children: '#rock' } })
    expect(rendered.props.children[1]).toMatchObject({ type: 'span', props: { children: 'Explore' } })
  })
})
