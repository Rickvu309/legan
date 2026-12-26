import { appendFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'

export const CLEAR_EVERY = 25

export const tabsFor = processors => Math.max(1, Math.min(4, Math.floor(processors * 0.75)))
export const storyTabs = String(tabsFor(availableParallelism()))

export const keepBuilt = path => path.startsWith('/assets/') ? { 'cache-control': 'max-age=31536000, immutable' } : {}

const START_EMPTY = `if (window === top) {
  localStorage.clear()
  sessionStorage.clear()
}`

export async function openStory(send, url) {
  const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: START_EMPTY })
  try {
    return await send('Page.navigate', { url })
  } finally {
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
  }
}

const LEFT = `(async () => [
  ...Object.keys(localStorage).map(k => 'local:' + k), ...Object.keys(sessionStorage).map(k => 'session:' + k),
  ...(await indexedDB.databases()).map(d => 'idb:' + d.name), ...(await caches.keys()).map(k => 'cache:' + k),
].join(' '))()`

export async function checkInTabs({ lane, tabs, entries, check, send }) {
  let next = 0
  let cleared = 0
  await Promise.all(tabs.map(async tab => {
    for (let opened = 1; next < entries.length; opened++) {
      const entry = entries[next++]
      await check(tab, entry)
      const { result } = await send(tab, 'Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: LEFT })
      if (result?.value) console.log(`\nLEFT ${lane} ${entry.id} ${result.value}`)
      if (opened % CLEAR_EVERY) continue
      await send(tab, 'HeapProfiler.collectGarbage')
      cleared++
    }
  }))
  if (!cleared) return
  const line = `${lane}: asked the browser ${cleared} times to clear the pages its tabs had left, after every ${CLEAR_EVERY} entries in a tab. Left to itself it keeps hundreds of them, runs out of memory and stops drawing.`
  console.log('\n' + line)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${line}\n`)
}
