/** A file in the ZIP: its path, its text, and whether it stands there as it is. */
type File = [path: string, text: string | Uint8Array<ArrayBuffer>, stored?: boolean]

const FULL = 0xffffffff

const deflate = async (plain: Uint8Array<ArrayBuffer>) =>
  new Uint8Array(await new Response(new Blob([plain]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())

const record = (size: number, fields: (view: DataView) => void) => {
  const bytes = new Uint8Array(size)
  fields(new DataView(bytes.buffer))
  return bytes
}

/**
 * A ZIP as Google Takeout gives one, made by hand. A `wide` one is written as those past 4 GB are, with its numbers in the
 * wider fields, and `comment` stands at its very end.
 */
export const takeoutZip = async (files: File[], { wide = false, comment = '' }: { wide?: boolean, comment?: string } = {}) => {
  const parts: Uint8Array[] = []
  const list: Uint8Array[] = []
  const sizeOf = (all: Uint8Array[]) => all.reduce((sum, { length }) => sum + length, 0)
  for (const [path, content, stored = false] of files) {
    const name = new TextEncoder().encode(path)
    const plain = typeof content === 'string' ? new TextEncoder().encode(content) : content
    const data = stored ? plain : await deflate(plain)
    const start = sizeOf(parts)
    const method = stored ? 0 : 8
    // the wider numbers stand behind another field, as a time of change does
    const extra = wide
      ? record(9 + 28, (view) => {
          view.setUint16(0, 0x5455, true)
          view.setUint16(2, 5, true)
          view.setUint16(9, 1, true)
          view.setUint16(11, 24, true)
          for (const [index, value] of [plain.length, data.length, start].entries()) view.setBigUint64(13 + index * 8, BigInt(value), true)
        })
      : new Uint8Array()
    parts.push(record(30, (view) => {
      view.setUint32(0, 0x04034b50, true)
      view.setUint16(8, method, true)
      view.setUint16(26, name.length, true)
    }), name, data)
    list.push(record(46, (view) => {
      view.setUint32(0, 0x02014b50, true)
      view.setUint16(10, method, true)
      view.setUint32(20, wide ? FULL : data.length, true)
      view.setUint32(24, wide ? FULL : plain.length, true)
      view.setUint16(28, name.length, true)
      view.setUint16(30, extra.length, true)
      view.setUint32(42, wide ? FULL : start, true)
    }), name, extra)
  }
  const listStart = sizeOf(parts)
  const listSize = sizeOf(list)
  const wideEnd = wide
    ? [record(56, (view) => {
        view.setUint32(0, 0x06064b50, true)
        view.setBigUint64(40, BigInt(listSize), true)
        view.setBigUint64(48, BigInt(listStart), true)
      }), record(20, (view) => {
        view.setUint32(0, 0x07064b50, true)
        view.setBigUint64(8, BigInt(listStart + listSize), true)
      })]
    : []
  const note = new TextEncoder().encode(comment)
  const end = record(22, (view) => {
    view.setUint32(0, 0x06054b50, true)
    view.setUint32(12, wide ? FULL : listSize, true)
    view.setUint32(16, wide ? FULL : listStart, true)
    view.setUint16(20, note.length, true)
  })
  return Buffer.concat([...parts, ...list, ...wideEnd, end, note])
}
