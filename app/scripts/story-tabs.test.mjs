import test from 'node:test'
import assert from 'node:assert/strict'
import { CLEAR_EVERY, checkInTabs, keepBuilt, openStory, tabsFor } from './story-tabs.mjs'

async function run(count, tabs = ['a', 'b']) {
  const log = Object.fromEntries(tabs.map(tab => [tab, []]))
  const said = []
  const real = console.log
  console.log = line => said.push(line)
  try {
    await checkInTabs({
      lane: 'a11y', tabs, entries: Array.from({ length: count }, (_, i) => i),
      check: async (tab, entry) => { await new Promise(ok => setImmediate(ok)); log[tab].push(entry) },
      send: async (tab, method) => { await new Promise(ok => setImmediate(ok)); log[tab].push(method) },
    })
  } finally { console.log = real }
  return { log, said: said.join('\n') }
}

test('every entry is checked once, and a tab clears its pages after every so many of its own entries', async () => {
  const { log, said } = await run(120)
  const entries = Object.values(log).flat().filter(one => typeof one === 'number')
  assert.deepEqual(entries.toSorted((a, b) => a - b), Array.from({ length: 120 }, (_, i) => i))
  for (const seen of Object.values(log)) {
    seen.forEach((one, i) => assert.equal(one === 'HeapProfiler.collectGarbage', i % (CLEAR_EVERY + 1) === CLEAR_EVERY))
  }
  assert.match(said, /a11y: asked the browser 4 times/)
})

test('a short list clears nothing and says nothing', async () => {
  const { log, said } = await run(CLEAR_EVERY * 2 - 2)
  assert.ok(Object.values(log).flat().every(one => typeof one === 'number'))
  assert.equal(said, '')
})

test('a processor stays free of tabs, with at least one tab and at most four', () => {
  assert.deepEqual([1, 2, 4, 6, 64].map(tabsFor), [1, 1, 3, 4, 4])
})

test('the browser keeps the built files, whose names change with their content, and nothing else', () => {
  assert.match(keepBuilt('/assets/StoryPage-abc.css')['cache-control'], /immutable/)
  for (const path of ['/iframe.html', '/index.json', '/fonts/inter.css']) assert.deepEqual(keepBuilt(path), {})
})

const browserThatRemoves = removed => async method => {
  if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: '1' }
  if (method === 'Page.navigate') return { frameId: 'story' }
  return removed()
}

test('a story that reloads while it opens is open, though the browser hears twice to drop the script that empties storage', async () => {
  assert.deepEqual(await openStory(browserThatRemoves(async () => { throw new Error('Script not found') }), 'http://x/'), { frameId: 'story' })
})

test('any other refusal to drop the script that empties storage is told', async () => {
  await assert.rejects(openStory(browserThatRemoves(async () => { throw new Error('Session with given id not found.') }), 'http://x/'), /Session with given id/)
})
