export type TransportResponse = {
  /** FKN served this answer over the viewer's connection, without a named relay. */
  fromDevice?: boolean
  status: number
  statusText: string
  headers: [string, string][]
  body: ReadableStream<Uint8Array> | null
}

export type TransportRequest = {
  method?: string
  headers?: Record<string, string>
  body?: ArrayBuffer | null
  redirect?: 'follow' | 'manual'
}

export type EgressApi = {
  libcurlFetch(
    requestId: string,
    url: string,
    options: TransportRequest,
  ): Promise<TransportResponse>
  cancelLibcurlFetch(requestId: string): Promise<void>
  /** Closes every connection and has the next ones go by another of FKN's servers. False when there was none. */
  leaveServer(): Promise<boolean>
}

export const EGRESS_KEY = 'yt-client-egress'
export const EGRESS_ABORT_ALL = 'yt-client-egress-abort-all'
