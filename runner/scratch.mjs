import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as after from './hub-usage.mjs'
import * as before from './hub-usage-before.mjs'
const sleep = ms => new Promise(ok => setTimeout(ok, ms))
for (const [name, { createUsage, readTotals }] of [['without the retry', before], ['with the retry', after]]) {
  let ended = 0
  let whole = 0
  for (let round = 0; round < 10; round++) {
    const home = { home: mkdtempSync(join(tmpdir(), 'scratch-')) }
    const lines = []
    const store = createUsage({ home, log: line => lines.push(line), saveMs: 1 })
    await store.start()
    let on = true
    const reader = (async () => { while (on) { await readTotals(home); await sleep(0) } })()
    for (let i = 0; i < 100; i++) { store.add({ start: new Date(), caller: 'c', account: 'a', model: 'm', kind: null, fresh: 1, cached: 1, written: 1, output: 1, counted: true, result: 'done' }); await sleep(5) }
    await store.close()
    on = false
    await reader
    const [rows] = Object.values((await readTotals(home))?.days ?? {})
    if (lines.length) ended++
    if (rows?.[0].requests === 100) whole++
  }
  console.log('SEEN', name, JSON.stringify({ rounds: 10, countEnded: ended, allCounted: whole }))
}
