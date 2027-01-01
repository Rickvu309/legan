import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { openBrowser } from './browser.mjs'

const PAGE = `<!doctype html><title>Made up</title><style>button { position: absolute; left: 20px; top: 20px; width: 100px; height: 30px }</style>
<button>Open</button><script>
const button = document.querySelector('button')
let presses = 0
button.addEventListener('click', () => presses++)
const move = ms => {
  const from = performance.now()
  const step = () => {
    const gone = Math.min(performance.now() - from, ms)
    button.style.top = 20 + gone + 'px'
    if (gone < ms) requestAnimationFrame(step)
  }
  step()
}
</script>`

test('a click waits until its control rests, for a second at most, and not at all when it rests already', { timeout: 60_000 }, async t => {
  const server = createServer((_, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE)).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const page = await openBrowser()
  t.after(async () => {
    await page.close()
    server.closeAllConnections()
    server.close()
  })
  await page.go(`http://127.0.0.1:${server.address().port}/`)
  const [{ backendDOMNodeId: button }] = await page.nodesNamed('button', 'Open')
  const click = async () => {
    const from = performance.now()
    await page.pointer(button)
    return { took: Math.round(performance.now() - from), presses: await page.js('presses') }
  }
  const still = await click()
  assert.equal(still.presses, 1)
  assert.ok(still.took < 300, `a click on a control that rests took ${still.took} ms`)
  await page.js('move(400)')
  const moving = await click()
  assert.equal(moving.presses, 2)
  assert.ok(moving.took >= 300 && moving.took < 900, `a click on a control that moves for 400 ms took ${moving.took} ms`)
  await page.js('move(600_000)')
  const endless = await click()
  assert.ok(endless.took >= 950 && endless.took < 1800, `a click on a control that never rests took ${endless.took} ms`)
})
