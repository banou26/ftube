import type { MountOptions } from '@fkn/lib/packages'
import type { InterfaceHost, InterfaceSurface } from '../../../src/interfaces/protocol'

import { attach } from '@fkn/lib/packages'

const origin = 'https://gfixture.sdbx.app'
const name = 'ftube-ui-fixture'
const pin = { name, uri: 'npm:' + name, version: '1.0.0', installedAt: 1 }

// Replace catalogue and navigation in the deterministic suite. Both ends still speak the SDK's port protocol.
export const waitForBroker = async () => ({
  account: {
    async onChange(listener: (change: { switched: boolean }) => void) {
      const changed = () => listener({ switched: true })
      window.addEventListener('interface-account-switch', changed)
      return () => window.removeEventListener('interface-account-switch', changed)
    },
  },
  packages: {
    async pick() {
      return [{ ...pin, origin: 'npm', installed: true }]
    },
    async list() {
      if (location.pathname === '/results' && document.body.hasAttribute('data-hold-check')) {
        document.body.removeAttribute('data-hold-check')
        await new Promise<void>(resolve => window.addEventListener('release-check', () => resolve(), { once: true }))
      }
      return document.body.hasAttribute('data-retired') ? [] : [pin]
    },
    async mount(uri: string, { iframe, signal, payload, protocol }: MountOptions) {
      // Simulate reading more public shelves during playback than a single grant retains.
      window.addEventListener('load-shelves', async () => {
        for (let i = 0; i < 18; i++) {
          const result = await (payload as InterfaceHost).read({ kind: 'search.v1', query: 'Maps & trails? #2' })
          if (result.kind !== 'videos' || result.items.length !== 15 || result.route) {
            document.body.dataset.loadedShelves = result.kind === 'error' ? result.reason : 'unexpected shelf'
            return
          }
        }
        document.body.dataset.loadedShelves = 'done'
      }, { once: true, signal })
      const channel = new MessageChannel()
      const done = Promise.withResolvers<void>()
      const ready = Promise.withResolvers<void>()
      const unmount = () => {
        channel.port1.close()
        iframe.src = 'about:blank'
        done.resolve()
      }
      window.addEventListener('interface-lost', () => done.resolve(), { signal })
      window.addEventListener('message', event => {
        if (event.source === iframe.contentWindow && event.origin === origin && event.data?.type === 'fkn-packages-ready') ready.resolve()
      }, { signal })
      iframe.src = origin + '/?fkn-src=' + encodeURIComponent(uri + '@' + pin.version)
      await ready.promise
      signal?.throwIfAborted()
      iframe.contentWindow!.postMessage({ type: 'fkn-packages-port', protocol, uri, name, version: pin.version }, origin, [channel.port2])
      const remote = await attach<InterfaceSurface>(channel.port1, payload, { signal })
      const event: typeof remote.event = async (revision, state) => {
        await remote.event(revision, state)
        // Withhold only the reply. The real guest has already rendered the new position.
        const flags = document.body.dataset
        if (!signal || signal.aborted || flags.holdEventAt !== String(Math.floor(state.seconds))) return
        flags.heldEvent = 'pending'
        await new Promise<void>(resolve => signal.addEventListener('abort', () => {
          flags.heldEvent = 'aborted'
          resolve()
        }, { once: true }))
      }
      return { remote: { ...remote, event }, closed: done.promise, unmount }
    },
  },
})
