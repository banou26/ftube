const FULL = 0xffffffff

const view = async (file: Blob, start: number, end?: number) => new DataView(await file.slice(start, end).arrayBuffer())

/** The list a ZIP has of its files, or undefined for a file that is no ZIP. */
const readList = async (zip: Blob) => {
  // the last record is 22 bytes long, with a comment of up to 64 KB behind it
  const end = await view(zip, -22 - 0xffff)
  let at = end.byteLength - 22
  while (at >= 0 && end.getUint32(at, true) !== 0x06054b50) at -= 1
  if (at < 0) return undefined
  const start = end.getUint32(at + 16, true)
  if (start !== FULL) return view(zip, start, start + end.getUint32(at + 12, true))
  // past 4 GB a wider record says it, and the 20 bytes ahead of the last one say where that is
  const record = Number(end.getBigUint64(at - 12, true))
  const wide = await view(zip, record, record + 56)
  const wideStart = Number(wide.getBigUint64(48, true))
  return view(zip, wideStart, wideStart + Number(wide.getBigUint64(40, true)))
}

/**
 * A reader for the text of each `.csv` file of up to `limit` bytes in a ZIP, in its order, or undefined for a file that is
 * no ZIP. Only what is asked for is read, and the list at the end: an export with somebody's own videos has gigabytes.
 */
export const csvReaders = async (zip: Blob, limit: number) => {
  const list = await readList(zip)
  if (!list) return undefined
  const readers: (() => Promise<string>)[] = []
  for (let at = 0; at < list.byteLength;) {
    const nameEnd = at + 46 + list.getUint16(at + 28, true)
    const extraEnd = nameEnd + list.getUint16(at + 30, true)
    // a number that does not fit is written full, and stands in the extra field with the id 1, in this order
    let wide = nameEnd
    while (wide < extraEnd && list.getUint16(wide, true) !== 1) wide += 4 + list.getUint16(wide + 2, true)
    wide += 4
    const numberAt = (field: number) => {
      const value = list.getUint32(at + field, true)
      if (value !== FULL) return value
      wide += 8
      return Number(list.getBigUint64(wide - 8, true))
    }
    const length = numberAt(24)
    const packed = numberAt(20)
    const start = numberAt(42)
    const isStored = list.getUint16(at + 10, true) === 0
    const name = new TextDecoder().decode(new Uint8Array(list.buffer, at + 46, nameEnd - at - 46))
    if (/\.csv$/i.test(name) && length <= limit) {
      readers.push(async () => {
        const head = await view(zip, start, start + 30)
        const from = start + 30 + head.getUint16(26, true) + head.getUint16(28, true)
        const data = zip.slice(from, from + packed)
        return isStored ? data.text() : new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).text()
      })
    }
    at = extraEnd + list.getUint16(at + 32, true)
  }
  return readers
}
