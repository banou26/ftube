// FKN tenant CSP builder reads /.well-known/fkn.json on youtube.fkn.app; missing files fall back to index.html (text/html).
import { expect, test } from './test'

test('serves /.well-known/fkn.json as JSON naming every app', async ({ request }) => {
  const answer = await request.get('/.well-known/fkn.json')
  expect(answer.status()).toBe(200)
  expect(answer.headers()['content-type']).toMatch(/^application\/json/)
  expect(await answer.json()).toEqual({ v: 1, embed: ['*'] })
})

test('serves unknown .well-known paths as HTML (control)', async ({ request }) => {
  const answer = await request.get('/.well-known/not-there.json')
  expect(answer.headers()['content-type']).toMatch(/^text\/html/)
})
