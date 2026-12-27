import { afterEach, expect, test } from 'bun:test'
import { watchServer } from './alive.js'

const real = { document: globalThis.document, fetch: globalThis.fetch }
afterEach(() => Object.assign(globalThis, real))

test('the first question waits until the page holds the watcher', async () => {
  globalThis.document = { hidden: true, addEventListener() {} }
  globalThis.fetch = async () => Response.json({ start: 'a' })
  const seen = []
  let heard
  const answered = new Promise(done => { heard = done })
  // As boot.js does it: what the app wants is done inside `push`.
  const server = watchServer(inbound => {
    const [kind] = Object.keys(inbound)
    seen.push(kind)
    if (kind === 'Woke') server.ask()
    if (kind === 'Heard') heard()
  })
  expect(seen).toEqual([])
  document.hidden = false
  server.begin()
  await answered
  document.hidden = true
  server.begin()
  expect(seen).toEqual(['Woke', 'Heard'])
})
