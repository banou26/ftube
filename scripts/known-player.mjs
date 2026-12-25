#!/usr/bin/env node
// Writes src/frame/known-player.json: where, in the file of YouTube's newest player, the few functions stand that sign a
// video's address, and nothing of the file itself. A player's id as the argument takes that one.

import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium, firefox, webkit } from 'playwright'
import { JsExtractor, Player, Utils } from 'youtubei.js'

// a request each, and the relay takes 40 at once from a visitor
const PARTS = 8

const newestId = async () => {
  const home = await (await fetch('https://www.youtube.com/?app=desktop&hl=en', { headers: { 'accept-language': 'en' } })).text()
  return home.match(/"PLAYER_JS_URL":"[^"]*?player\\?\/([\w-]+)/)?.[1]
}

const playerId = process.argv[2] ?? await newestId()
if (!playerId) throw new Error('YouTube names no player')

// the player for videos on other sites signs as the watch page's does, and is a third smaller
const file = `https://www.youtube.com/s/player/${playerId}/player_embed_es6.vflset/en_US/base.js`
const source = await (await fetch(file)).text()
if (Buffer.byteLength(source) !== source.length) throw new Error('a place in the file is not a byte of it')

// youtubei.js takes far more out of the file than a signature needs, one definition after the other
const definitions = []
const { renderNode } = JsExtractor.prototype
JsExtractor.prototype.renderNode = function (...args) {
  definitions.push(renderNode.apply(this, args))
  return definitions.at(-1)
}
const { signature_timestamp: signatureTimestamp, data: { output } } = await Player.create(undefined, async () => new Response(source), undefined, playerId)
const last = definitions.at(-1)
const [head, tail] = [output.slice(0, output.indexOf(definitions[0])), output.slice(output.lastIndexOf(last) + last.length)]
const declared = head.match(/\n\s*var ([\w$, ]+);\n/)
if (!declared) throw new Error('youtubei.js declares the names in another way now')

const nameOf = text => text.match(/^\s*(?:var )?([\w$.]+) = /)?.[1]
const scriptOf = kept => {
  const names = declared[1].split(', ').filter(name => kept.some(text => nameOf(text) === name))
  return `${head.replace(declared[0], () => `\nvar ${names.join(',')};\n`)}${kept.join('\n')}${tail}`
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const madeUp = length => Array.from(crypto.getRandomValues(new Uint8Array(length)), byte => LETTERS[byte % 64]).join('')
const samplesOf = count => Array.from({ length: count }, (_, i) => [madeUp(17), 'sp', madeUp(96 + i % 12)])

const browsers = await Promise.all([
  chromium.launch({ args: ['--mute-audio'] }),
  firefox.launch({ firefoxUserPrefs: { 'media.volume_scale': '0.0' } }),
  webkit.launch(),
])
const pages = await Promise.all(browsers.map(browser => browser.newPage()))

/** What each browser makes of these signatures with a script, or undefined where it fails or never ends. */
const answersOf = (script, samples) => Promise.all(pages.map(page => page.evaluate(code => new Promise(done => {
  const worker = new Worker(URL.createObjectURL(new Blob([code])))
  const end = answers => { clearTimeout(timer); worker.terminate(); done(answers) }
  const timer = setTimeout(end, 5_000)
  worker.onmessage = ({ data }) => end(data)
  worker.onerror = event => { event.preventDefault(); end() }
}), `${script}\npostMessage(JSON.stringify(${JSON.stringify(samples)}.map(sample => process(...sample))))\n${Utils.getNsigProcessorFn().replace(/return process.*$/, '')}`)))

const samples = samplesOf(20)
const expected = (await answersOf(output, samples))[0]
const signed = JSON.parse(expected ?? '[]')
// where youtubei.js missed a function, `n` comes back as it was, or behind a note
if (new Set(signed.flatMap(({ n, sig }) => [n, sig])).size !== 40 || signed.some(({ n }, i) => n.includes(samples[i][0]))) throw new Error('the player does not sign')
const signs = async (script, samples, expected) => (await answersOf(script, samples)).every(answers => answers === expected)

let kept = definitions
for (let size = 256; size >= 1; size /= 2) {
  for (let i = 0; i < kept.length;) {
    const less = kept.toSpliced(i, size)
    if (await signs(scriptOf(less), samples, expected)) kept = less
    else i += size
  }
}
const script = scriptOf(kept)
const more = samplesOf(2_000)
if (!await signs(script, more, (await answersOf(output, more))[0])) throw new Error('it does not sign alike with less, or in every browser')
await Promise.all(browsers.map(browser => browser.close()))

// each definition is its name and a piece of the file
const pieces = []
let written = 0
for (const text of kept) {
  const value = text.slice(text.indexOf(' = ') + 3).replace(/;$/, '')
  const from = source.indexOf(value)
  if (from < 0) throw new Error(`not in the file as it is: ${text.slice(0, 80)}`)
  const start = script.indexOf(text, written) + text.indexOf(value)
  pieces.push(script.slice(written, start), [from, from + value.length])
  written = start + value.length
}
pieces.push(script.slice(written))

// all of it but the widest gaps between them
const places = pieces.filter(Array.isArray).toSorted((a, b) => a[0] - b[0])
const gapBefore = i => places[i][0] - Math.max(0, ...places.slice(0, i).map(([, to]) => to))
const starts = places.map((_, i) => i).slice(1).toSorted((a, b) => gapBefore(b) - gapBefore(a)).slice(0, PARTS - 1).concat(0).toSorted((a, b) => a - b)
const parts = starts.map((start, i) => {
  const part = places.slice(start, starts[i + 1])
  return [part[0][0], Math.max(...part.map(([, to]) => to))]
})
const code = pieces.map(piece => {
  if (!Array.isArray(piece)) return piece
  const part = parts.findIndex(([from, to]) => piece[0] >= from && piece[1] <= to)
  return [part, piece[0] - parts[part][0], piece[1] - parts[part][0]]
})
const hash = createHash('sha256').update(script).digest('base64')
writeFileSync(resolve(import.meta.dirname, '../src/frame/known-player.json'), `${JSON.stringify({ playerId, signatureTimestamp, file, parts, code, hash })}\n`)
console.log(`${playerId} of day ${signatureTimestamp}: ${kept.length} of ${definitions.length} definitions, `
  + `in ${parts.length} parts of ${parts.reduce((sum, [from, to]) => sum + to - from, 0)} characters`)
