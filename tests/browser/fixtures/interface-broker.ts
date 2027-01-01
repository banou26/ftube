import type { MountOptions } from '@fkn/lib/packages'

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
      return document.body.hasAttribute('data-retired') ? [] : [pin]
    },
    async mount(uri: string, { iframe, signal, payload, protocol }: MountOptions) {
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
      const remote = await attach(channel.port1, payload, { signal })
      return { remote, closed: done.promise, unmount }
    },
  },
})
