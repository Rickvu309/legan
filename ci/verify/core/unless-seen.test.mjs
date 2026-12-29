import assert from 'node:assert/strict'
import { test } from 'node:test'
import { holdsName } from './browser.mjs'
import { createDriver } from './driver.mjs'
import { forAgent, parseStep, readSteps } from './steps.mjs'

const step = parseStep(forAgent(readSteps(new URL('../walk/quickstart-factory-build.steps', import.meta.url)), true, true)
  .find(line => line.startsWith('unless-seen') && line.includes('click')))

function onPage({ text = '', button = null, later = 0 }) {
  const clicked = []
  let reads = 0
  const named = (role, name) => {
    if (reads < later || button === null) return []
    if (role === 'form') return name === 'Accept attempt 1' ? [{ backendDOMNodeId: 1 }] : []
    return role === 'button' && holdsName(button, name.slice(1)) ? [{ backendDOMNodeId: 2 }] : []
  }
  const page = {
    text: async () => (reads++ < later ? '' : text),
    nodesNamed: async (role, name) => named(role, name),
    pointer: async id => { clicked.push(id) },
    quiet: async () => {},
    sleep: () => new Promise(done => setTimeout(done, 5)),
    cdp: { send: async method => (method === 'DOM.resolveNode' ? { object: { objectId: 'node' } } : { result: { value: true } }) },
  }
  const driver = createDriver({ page, site: 'http://localhost', dir: '.', downloads: null, account: {}, control: null, live: true, timeout: 200 })
  return { clicked, run: () => driver.run(step) }
}

for (const button of ['Accept anyway', 'Accept anyway Ctrl Enter', 'Accept attempt 1', 'Accept attempt 1 Ctrl Enter', 'Accept', 'Accept Ctrl Enter']) {
  test(`the last question of a review is answered when its button is "${button}"`, async () => {
    const page = onPage({ button, later: 2 })
    await page.run()
    assert.deepEqual(page.clicked, [2])
  })
}

test('a review that asks nothing more goes on without a click', async () => {
  const page = onPage({ text: 'WO-1 Accepted, not delivered', later: 2 })
  await page.run()
  assert.deepEqual(page.clicked, [])
})

test('neither the question nor the accepted state is a failure that names both', async () => {
  await assert.rejects(onPage({ button: 'Back' }).run(), /timed out .*"Accepted, not delivered" on the page or button "~Accept"/)
})
