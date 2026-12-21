import { describe, expect, it, vi } from 'vite-plus/test'

import { createSessionLane } from '../../../src/frame/lanes'
import { RELAY_NONCE_HEADER } from '../../../src/engine/relay-nonce'

const jsonBody = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).buffer as ArrayBuffer

describe('createSessionLane relayNonce option', () => {
  it('attaches a fresh x-fkn-nonce header on FEwhat_to_watch browse when relayNonce is true', async () => {
    const seenHeaders: Record<string, string>[] = []
    const lane = createSessionLane(
      async (_url, request) => {
        seenHeaders.push(request.headers ?? {})
        return { status: 200, statusText: 'OK', headers: [], body: new ArrayBuffer(0) }
      },
      vi.fn(),
      undefined,
      undefined,
      { relayNonce: true },
    )

    const url = 'https://www.youtube.com/youtubei/v1/browse?prettyPrint=false'
    const request = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: jsonBody({ context: {}, browseId: 'FEwhat_to_watch' }),
    }
    await lane(url, request)
    await lane(url, request)

    expect(seenHeaders).toHaveLength(2)
    expect(seenHeaders[0]![RELAY_NONCE_HEADER]).toMatch(/^[0-9a-f-]{36}$/)
    expect(seenHeaders[1]![RELAY_NONCE_HEADER]).toMatch(/^[0-9a-f-]{36}$/)
    expect(seenHeaders[0]![RELAY_NONCE_HEADER]).not.toBe(seenHeaders[1]![RELAY_NONCE_HEADER])
  })

  it('omits x-fkn-nonce when relayNonce is false or omitted', async () => {
    const seenHeaders: Record<string, string>[] = []
    const lane = createSessionLane(
      async (_url, request) => {
        seenHeaders.push(request.headers ?? {})
        return { status: 200, statusText: 'OK', headers: [], body: new ArrayBuffer(0) }
      },
      vi.fn(),
    )

    const url = 'https://www.youtube.com/youtubei/v1/browse?prettyPrint=false'
    const request = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: jsonBody({ context: {}, browseId: 'FEwhat_to_watch' }),
    }
    await lane(url, request)

    expect(seenHeaders[0]![RELAY_NONCE_HEADER]).toBeUndefined()
  })

  it('omits x-fkn-nonce on shared channel browse calls even when relayNonce is true', async () => {
    const seenHeaders: Record<string, string>[] = []
    const lane = createSessionLane(
      async (_url, request) => {
        seenHeaders.push(request.headers ?? {})
        return { status: 200, statusText: 'OK', headers: [], body: new ArrayBuffer(0) }
      },
      vi.fn(),
      undefined,
      undefined,
      { relayNonce: true },
    )

    const url = 'https://www.youtube.com/youtubei/v1/browse?prettyPrint=false'
    const request = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: jsonBody({ context: {}, browseId: 'UCBJycsmduvYEL83R_U4JriQ' }),
    }
    await lane(url, request)

    expect(seenHeaders[0]![RELAY_NONCE_HEADER]).toBeUndefined()
  })
})
