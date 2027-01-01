import type { InstalledPackage } from '@fkn/lib/packages'

import { fkn, name } from '../../package.json'
import { waitForBroker } from '../engine/platform'
import { UI_PROTOCOL } from './protocol'

export type InterfacePin = InstalledPackage & { version: string }

const npmUri = /^npm:(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/
const exactVersion = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}(?:-([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*))?(?:\+[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)?$/

const permitted = (item: InstalledPackage): item is InterfacePin => {
  if (typeof item.version !== 'string' || item.version.length > 64) return false
  const version = exactVersion.exec(item.version)
  return !!version && !version[1]?.split('.').some(part => /^0\d+$/.test(part))
    && item.uri.length <= 218 && npmUri.test(item.uri)
    && item.uri !== `npm:${name}` && item.uri !== 'npm:@banou/yt-client'
    && (item.appId === undefined || (item.appId !== fkn.app && /^fkn:app:1[a-z2-7]{52}$/.test(item.appId)))
    && Number.isSafeInteger(item.installedAt) && item.installedAt >= 0
    && item.temporary === undefined && item.protocol === undefined
}

const listedPin = async (
  packages: typeof import('@fkn/lib/packages'),
  uri: string,
  signal: AbortSignal,
  pin?: InterfacePin,
): Promise<InterfacePin> => {
  signal.throwIfAborted()
  const records = await packages.list()
  signal.throwIfAborted()
  const [held, duplicate] = records.filter(item => item.uri === uri)
  if (!held || duplicate || !permitted(held)) throw new Error('Unavailable interface')
  if (pin && (!permitted(pin) || pin.version !== held.version || pin.installedAt !== held.installedAt || pin.appId !== held.appId)) {
    throw new Error('Interface changed')
  }
  return held
}

export const pickInterface = async (signal: AbortSignal): Promise<InterfacePin | undefined> => {
  signal.throwIfAborted()
  const { packages } = await waitForBroker()
  signal.throwIfAborted()
  const selected = await packages.pick({ type: 'plugin', id: 'ftube-ui', extra: [UI_PROTOCOL] }, { title: 'Add interface', signal })
  signal.throwIfAborted()
  if (!selected.length) return
  const [choice] = selected
  if (selected.length !== 1 || !choice?.installed || choice.origin !== 'npm') throw new Error('Interface not installed')
  const pin = await listedPin(packages, choice.uri, signal)
  if (choice.version !== pin.version) throw new Error('Interface changed')
  return pin
}

export const checkPin = async (pin: InterfacePin, signal: AbortSignal): Promise<InterfacePin> => {
  signal.throwIfAborted()
  return listedPin((await waitForBroker()).packages, pin.uri, signal, pin)
}

const mountPage = '/__sdbx__/mount.html'
const appTenant = (id: string) => '0a' + id.slice('fkn:app:'.length) + '.sdbx.app'
const tenant = (url: URL | null): url is URL => !!url && url.protocol === 'https:' && !url.username && !url.password
  && !url.port && url.hostname !== 'proxy.sdbx.app' && /^[0-9a-v][a-z0-9]{1,62}\.sdbx\.app$/.test(url.hostname)

// A new install can use FKN's intermediary on the caller's own tenant. Only its guest may run the interface.
const separateTenant = (address: string, pin: InterfacePin) => {
  let target = URL.parse(address)
  if (!tenant(target)) return false
  if (target.origin === location.origin) {
    if (target.pathname !== mountPage || target.hash || target.searchParams.size !== 1) return false
    target = URL.parse(target.searchParams.get('address') ?? '')
    if (!tenant(target)) return false
  }
  const hints = target.searchParams.getAll('fkn-src')
  if (hints.length && (hints.length !== 1 || hints[0] !== `${pin.uri}@${pin.version}`)) return false
  // Sibling policy digits can name the same app.
  const body = target.hostname.slice(1)
  return target.pathname !== mountPage && body !== location.hostname.slice(1) && body !== appTenant(fkn.app)
    && (pin.appId === undefined || body === appTenant(pin.appId))
}

// The SDK first reveals the tenant by assigning src. A load handler would be too late to check it.
const guardFrame = (iframe: HTMLIFrameElement, pin: InterfacePin, signal: AbortSignal) => {
  iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin')
  iframe.referrerPolicy = 'origin'
  iframe.allowFullscreen = false
  iframe.allow = globalThis.crossOriginIsolated ? 'cross-origin-isolated' : ''
  const native = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'src')!
  let approved: string | undefined
  Object.defineProperty(iframe, 'src', {
    get: () => native.get!.call(iframe),
    set(value: string) {
      if (value !== 'about:blank') {
        signal.throwIfAborted()
        if (approved || !separateTenant(value, pin)) throw new Error('Invalid interface origin')
        approved = value
      }
      native.set!.call(iframe, value)
    },
  })
  return () => !!approved && iframe.src === approved
}

/** The caller supplies a fresh frame and aborts the attempt on exit, timeout or failed startup. */
export const mountInterface = async <Surface extends object>(
  pin: InterfacePin,
  iframe: HTMLIFrameElement,
  host: object,
  signal: AbortSignal,
  lost: () => void,
) => {
  signal.throwIfAborted()
  const { packages, account } = await waitForBroker()
  signal.throwIfAborted()
  const unsubscribe = await account.onChange(change => {
    if (change.switched && !signal.aborted) lost()
  })
  if (signal.aborted) {
    unsubscribe()
    signal.throwIfAborted()
  }
  signal.addEventListener('abort', unsubscribe, { once: true })
  const installed = await listedPin(packages, pin.uri, signal, pin)
  signal.throwIfAborted()
  const unchanged = guardFrame(iframe, installed, signal)
  const link = await packages.mount<Surface>(installed.uri, { iframe, protocol: UI_PROTOCOL, payload: host, signal })
  if (signal.aborted) {
    link.unmount()
    signal.throwIfAborted()
  }
  signal.addEventListener('abort', () => link.unmount(), { once: true })
  void link.closed.then(() => { if (!signal.aborted) lost() })
  const current = await listedPin(packages, installed.uri, signal, installed)
  signal.throwIfAborted()
  if (!unchanged()) throw new Error('Interface address changed')
  return { remote: link.remote, pin: current }
}
