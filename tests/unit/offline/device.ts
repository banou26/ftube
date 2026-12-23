import { storage } from '@banou/ponyfill'
import { vi } from 'vite-plus/test'

/** The browser's own file system and its locks, with everything in memory. */
export const fakeDevice = () => {
  const videos = new Map<string, Map<string, File>>()
  const held = new Set<string>()
  const device = {
    /** What the next writes end in. */
    refusal: undefined as Error | undefined,
    /** What became of every file that was begun. */
    begun: [] as { name: string, state: 'open' | 'closed' | 'aborted' }[],
    /** What is on the device of a video, text for all but the picture and the sound. */
    read: async (id: string) => Object.fromEntries(await Promise.all([...videos.get(id) ?? []].map(async ([name, file]) =>
      [name, name === 'video' || name === 'audio' ? [...new Uint8Array(await file.arrayBuffer())] : name === 'about.json' ? JSON.parse(await file.text()) as unknown : await file.text()] as const))),
    hold: (id: string) => {
      held.add(`ftube-kept:${id}`)
      return () => held.delete(`ftube-kept:${id}`)
    },
    ids: () => [...videos.keys()],
    locks: {
      request: async (name: string, _options: object, work: (lock: object | null) => unknown) => {
        if (held.has(name)) return work(null)
        held.add(name)
        try {
          return await work({ name })
        } finally {
          held.delete(name)
        }
      },
    },
  }
  const missing = () => new DOMException('A requested file could not be found', 'NotFoundError')

  const handle = (files: Map<string, File>, name: string) => ({
    getFile: async () => files.get(name) ?? Promise.reject(missing()),
    createWritable: async () => {
      if (device.refusal) throw device.refusal
      const parts: BlobPart[] = []
      const file: typeof device.begun[number] = { name, state: 'open' }
      device.begun.push(file)
      return {
        write: async (part: BlobPart) => {
          if (device.refusal) throw device.refusal
          parts.push(part)
        },
        close: async () => {
          file.state = 'closed'
          files.set(name, new File(parts, name))
        },
        abort: async () => {
          if (file.state === 'open') file.state = 'aborted'
        },
      }
    },
  })
  const kept = {
    keys: async function* () { yield* videos.keys() },
    getDirectoryHandle: async (id: string, { create = false } = {}) => {
      if (!videos.has(id) && !create) throw missing()
      const files = videos.get(id) ?? new Map<string, File>()
      videos.set(id, files)
      return {
        getFileHandle: async (name: string, { create = false } = {}) => {
          if (!files.has(name) && !create) throw missing()
          return handle(files, name)
        },
        values: async function* () { for (const name of files.keys()) yield handle(files, name) },
      }
    },
    removeEntry: async (id: string) => {
      if (!videos.delete(id)) throw missing()
    },
  }
  vi.spyOn(storage, 'getDirectory').mockResolvedValue({ getDirectoryHandle: async () => kept } as unknown as FileSystemDirectoryHandle)
  return device
}
