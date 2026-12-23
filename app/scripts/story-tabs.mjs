import { appendFileSync } from 'node:fs'

export const CLEAR_EVERY = 25

export async function checkInTabs({ lane, tabs, entries, check, send }) {
  let next = 0
  let cleared = 0
  await Promise.all(tabs.map(async tab => {
    for (let opened = 1; next < entries.length; opened++) {
      await check(tab, entries[next++])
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
