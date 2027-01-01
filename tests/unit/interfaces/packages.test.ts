import type { MountOptions } from '@fkn/lib/packages'
import type { InterfacePin } from '../../../src/interfaces/packages'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { fkn } from '../../../package.json'
import { checkPin, mountInterface, pickInterface } from '../../../src/interfaces/packages'

const packages = vi.hoisted(() => ({ pick: vi.fn(), list: vi.fn(), mount: vi.fn() }))
const account = vi.hoisted(() => ({ onChange: vi.fn() }))
vi.mock('../../../src/engine/platform', () => ({ waitForBroker: async () => ({ packages, account }) }))

const pin = { uri: 'npm:@example/interface', name: '@example/interface', version: '1.2.3', installedAt: 5 }
const picked = { uri: pin.uri, version: pin.version, installed: true, origin: 'npm' }
const here = 'https://0caller.sdbx.app'
const site = 'https://ftube.fkn.app'
const guest = 'https://gexample.sdbx.app/?fkn-src=' + encodeURIComponent(pin.uri + '@' + pin.version) + '&other=2#boot'
const wrapped = (address: string) => here + '/__sdbx__/mount.html?' + new URLSearchParams({ address })
const signed = (app: string) => 'https://g0a' + app.slice('fkn:app:'.length) + '.sdbx.app/'

class Frame {
  setAttribute = vi.fn()
  address = ''
  get src() { return this.address }
  set src(value: string) { this.address = value }
}

const attempt = (address = guest, choice: InterfacePin = pin, delay = Promise.resolve()) => {
  const frame = new Frame()
  const iframe = frame as unknown as HTMLIFrameElement
  const controller = new AbortController()
  const host = { ready: vi.fn() }
  const remote = { ping: vi.fn(async () => true) }
  const lost = vi.fn()
  const started = Promise.withResolvers<void>()
  const closed = Promise.withResolvers<void>()
  const unmount = vi.fn(() => {
    iframe.src = 'about:blank'
    closed.resolve()
  })
  packages.list.mockResolvedValue([choice])
  packages.mount.mockImplementation(async (_uri: string, options: MountOptions) => {
    options.iframe.src = address
    started.resolve()
    await delay
    return { frame: iframe, unmount, remote, closed: closed.promise }
  })
  const run = () => mountInterface<typeof remote>(choice, iframe, host, controller.signal, lost)
  return { frame, iframe, run, host, controller, lost, started: started.promise, closed, unmount }
}

beforeEach(() => {
  account.onChange.mockResolvedValue(() => {})
  vi.stubGlobal('HTMLIFrameElement', Frame)
  vi.stubGlobal('location', new URL(here))
  packages.pick.mockResolvedValue([picked])
  packages.list.mockResolvedValue([pin])
})

afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

describe('FTube interface selection', () => {
  it('asks for one matching plugin and keeps the exact record for that URI', async () => {
    const { signal } = new AbortController()
    packages.list.mockResolvedValue([{ ...pin, uri: 'npm:other' }, pin])
    await expect(pickInterface(signal)).resolves.toEqual(pin)
    expect(packages.pick).toHaveBeenCalledWith(
      { type: 'plugin', id: 'ftube-ui', extra: ['ftube-ui@1'] }, { title: 'Add interface', signal },
    )
    expect(packages.mount).not.toHaveBeenCalled()
  })

  it('does nothing on dismissal or cancellation', async () => {
    packages.pick.mockResolvedValueOnce([])
    await expect(pickInterface(new AbortController().signal)).resolves.toBeUndefined()
    await expect(pickInterface(AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
    expect(packages.pick).toHaveBeenCalledOnce()
    expect(packages.list).not.toHaveBeenCalled()
  })

  it.each([
    [[], [picked]],
    [[pin, pin], [picked]],
    [[pin], [picked, picked]],
    [[pin], [{ ...picked, version: '2.0.0' }]],
    [[pin], [{ ...picked, installed: false }]],
  ])('refuses a missing, ambiguous or changed install (%#)', async (records, choices) => {
    packages.list.mockResolvedValue(records)
    packages.pick.mockResolvedValue(choices)
    await expect(pickInterface(new AbortController().signal)).rejects.toThrow()
  })

  it.each([
    { version: null }, { version: '' }, { version: 'latest' }, { version: '^1.2.3' }, { version: '1.2' },
    { version: '01.0.0' }, { version: '1.0.0-01' }, { version: '1.0.0-a..b' },
    { uri: 'https:ftube.fkn.app' }, { uri: 'https:youtube.fkn.app' }, { uri: 'https-pkg:example.org/app' },
    { uri: 'npm:@banou/ftube' }, { uri: 'npm:@banou/yt-client' }, { uri: 'npm:@banou/ftube@1.2.3' },
    { uri: 'npm:app@1.2.3' }, { uri: 'npm:bad/name' }, { uri: 'npm:../app' }, { appId: fkn.app }, { appId: '' },
    { protocol: 'ftube-ui@1' }, { temporary: true }, { installedAt: NaN },
  ])('refuses an ineligible installed record %j', async fields => {
    const item = { ...pin, ...fields }
    packages.pick.mockResolvedValue([{ ...picked, uri: item.uri, version: item.version }])
    packages.list.mockResolvedValue([item])
    await expect(pickInterface(new AbortController().signal)).rejects.toThrow('Unavailable interface')
  })

  it('recognizes exact prereleases and checks the original pin on resume', async () => {
    const { signal } = new AbortController()
    const original = { ...pin, uri: 'npm:interface', version: '1.0.0-site.4+build.01' }
    packages.list.mockResolvedValue([original])
    await expect(checkPin(original, signal)).resolves.toEqual(original)
    await expect(checkPin({ ...original, temporary: true }, signal)).rejects.toThrow()
    await expect(checkPin({ ...original, protocol: 'ftube-ui@1' }, signal)).rejects.toThrow()
  })
})

describe('FTube interface mount', () => {
  it('releases a visit on an FKN account switch, and unregisters on exit', async () => {
    const unsubscribe = vi.fn()
    account.onChange.mockResolvedValueOnce(unsubscribe)
    const { run, lost, controller } = attempt()
    await run()
    const changed = account.onChange.mock.lastCall![0]
    changed({ switched: false })
    expect(lost).not.toHaveBeenCalled()
    changed({ switched: true })
    expect(lost).toHaveBeenCalledOnce()
    controller.abort()
    expect(unsubscribe).toHaveBeenCalledOnce()
    changed({ switched: true })
    expect(lost).toHaveBeenCalledOnce()
  })

  it.each([guest, wrapped(guest)])('checks %s and releases the mount on abort', async address => {
    const { run, frame, iframe, host, lost, closed, controller, unmount } = attempt(address)
    const { remote, pin: current } = await run()
    expect(current).toEqual(pin)
    expect(await remote.ping()).toBe(true)
    expect(packages.list).toHaveBeenCalledTimes(2)
    expect(packages.mount).toHaveBeenCalledWith(pin.uri, { iframe, signal: controller.signal, payload: host, protocol: 'ftube-ui@1' })
    expect(frame.setAttribute).toHaveBeenCalledWith('sandbox', 'allow-scripts allow-same-origin')
    expect(iframe).toMatchObject({ src: address, referrerPolicy: 'origin', allowFullscreen: false, allow: '' })
    controller.abort()
    await closed.promise
    expect(unmount).toHaveBeenCalledOnce()
    expect(iframe.src).toBe('about:blank')
    expect(lost).not.toHaveBeenCalled()
  })

  it('delegates isolation only when required and reports a package disconnect', async () => {
    vi.stubGlobal('location', new URL(site))
    vi.stubGlobal('crossOriginIsolated', true)
    const appId = 'fkn:app:1' + 'a'.repeat(52)
    const { run, iframe, lost, closed, controller } = attempt(signed(appId), { ...pin, appId })
    await run()
    expect(iframe.allow).toBe('cross-origin-isolated')
    closed.resolve()
    await closed.promise
    expect(lost).toHaveBeenCalledOnce()
    controller.abort()
  })

  it.each([
    site, here, 'https://gcaller.sdbx.app/', 'https://other.example/', 'https://proxy.sdbx.app/',
    'https://gapp.sdbx.app.example.org/', 'https://gapp.sdbx.app:444/', 'https://u:p@gapp.sdbx.app/',
    'http://gapp.sdbx.app/', 'https://s-host.sdbx.app/', signed(fkn.app), wrapped(signed(fkn.app)),
    wrapped(here), wrapped(site), wrapped(wrapped(guest)), wrapped('bad'), wrapped(guest) + '&address=' + guest,
    here + '/__sdbx__/mount.html', wrapped(guest).replace(here, 'https://0other.sdbx.app'),
    wrapped(guest).replace('/__sdbx__/mount.html', '/other'),
    guest.replace(pin.version, '1.2.4'), wrapped(guest.replace('other', 'fkn-src')),
  ])('refuses %s before the native setter runs', async address => {
    const { run, frame } = attempt(address)
    await expect(run()).rejects.toThrow('Invalid interface origin')
    expect(frame.address).toBe('')
  })

  it('rejects the intermediary on the public website and a mismatched signed tenant', async () => {
    vi.stubGlobal('location', new URL(site))
    await expect(attempt(wrapped(guest).replace(here, site)).run()).rejects.toThrow('Invalid interface origin')
    await expect(attempt(guest, { ...pin, appId: 'fkn:app:1' + 'a'.repeat(52) }).run()).rejects.toThrow('Invalid interface origin')
  })

  it.each([
    { records: [] },
    { records: [{ ...pin, installedAt: 6 }] },
    { records: [{ ...pin, version: '2.0.0' }] },
    { records: [{ ...pin, appId: 'fkn:app:1' + 'a'.repeat(52) }] },
  ])('checks the pin before and after mounting (%#)', async ({ records }) => {
    const { run, controller } = attempt()
    packages.list.mockResolvedValueOnce(records)
    await expect(run()).rejects.toThrow()
    expect(packages.mount).not.toHaveBeenCalled()
    packages.list.mockResolvedValueOnce([pin]).mockResolvedValueOnce(records)
    await expect(run()).rejects.toThrow()
    expect(packages.mount).toHaveBeenCalledOnce()
    controller.abort()
  })

  it('refuses a late navigation after cancellation', async () => {
    const { run, controller, frame } = attempt()
    packages.mount.mockImplementationOnce(async (_uri: string, options: MountOptions) => {
      controller.abort()
      options.iframe.src = guest
    })
    await expect(run()).rejects.toMatchObject({ name: 'AbortError' })
    expect(frame.address).toBe('')
  })

  it('refuses a different address after the handshake', async () => {
    const ready = Promise.withResolvers<void>()
    const { run, frame, started, controller } = attempt(wrapped(guest), pin, ready.promise)
    const opening = run()
    await started
    frame.address = wrapped('https://0other.sdbx.app/')
    ready.resolve()
    await expect(opening).rejects.toThrow('Interface address changed')
    controller.abort()
  })

  it('releases a late connection even when the provider ignored cancellation', async () => {
    const ready = Promise.withResolvers<void>()
    const { run, started, controller, unmount, lost } = attempt(guest, pin, ready.promise)
    const opening = run()
    await started
    controller.abort()
    ready.resolve()
    await expect(opening).rejects.toMatchObject({ name: 'AbortError' })
    expect(unmount).toHaveBeenCalledOnce()
    expect(lost).not.toHaveBeenCalled()
  })
})
