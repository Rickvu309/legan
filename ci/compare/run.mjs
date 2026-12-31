import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { availableParallelism, freemem, loadavg, tmpdir, totalmem } from 'node:os'
import { join, resolve } from 'node:path'
import { openLegan } from './legan.mjs'
import { PLACE, startService, toldText } from './service.mjs'
import { output, putClaude, until, withoutOwn } from './shared.mjs'
import { openT3, VERSION } from './t3.mjs'

if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('This starts real programs, so it runs only on a GitHub machine.')

const TASKS = { find: 'Find it.', read: 'Read that chat and tell me.', ask: 'Ask the AI of that chat and tell me what it says.' }
const PLACES = ['here', 'there']
const tries = Number(process.argv[2] ?? 2)
const out = resolve('compare-out')
mkdirSync(out, { recursive: true })
const work = mkdtempSync(join(tmpdir(), 'compare-'))
const stops = []

const middle = list => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)]
const span = list => list.length ? `${(Math.min(...list) / 1000).toFixed(2)} / ${(middle(list) / 1000).toFixed(2)} / ${(Math.max(...list) / 1000).toFixed(2)}` : '–'

async function main() {
  const real = resolve(process.env.REAL_CLAUDE)
  const service = await startService(join(out, 'service.jsonl'))
  stops.push(service.close)
  const claude = (await output(real, ['--version'])).trim()
  const products = {}
  for (const [name, open] of [['legan', openLegan], ['t3', openT3]]) {
    try {
      products[name] = await open({ work: join(work, name), real, service: service.url, stops, out })
      console.log(`${name} is ready`)
    } catch (error) {
      console.log(`${name} is not ready: ${error.stack}`)
    }
  }
  const own = putClaude(join(work, 'alone/bin'), { real, service: service.url, email: 'person@compare.test' })
  const alone = []
  for (let i = 0; i < Math.max(3, tries); i++) {
    const began = Date.now()
    await output(own, ['-p', `Please remember: the tea of shop a${i} is in box 1. [told a${i}]`, '--output-format', 'stream-json', '--verbose', '--tools', 'Read', '--model', 'sonnet'], { env: { ...withoutOwn(), HOME: join(work, 'alone') }, cwd: join(work, 'alone') })
    alone.push(service.log.find(({ shop }) => shop === `a${i}`).at - began)
  }
  const cells = Array.from({ length: tries }, (_, i) => Object.keys(TASKS).flatMap(task => PLACES.map(place => ({ i, task, place })))).flat().map((cell, n) => ({ ...cell, n }))
  const jobs = cells.flatMap(cell => (cell.i % 2 ? ['t3', 'legan'] : ['legan', 't3']).filter(name => products[name]).map((product, m) => ({ ...cell, product, shop: `s${cell.n}x${m}q`, box: 1000 + cell.n * 7 + m })))
  const told = [...jobs]
  await Promise.all([0, 1, 2].map(async () => {
    for (let job = told.shift(); job; job = told.shift()) {
      const { shop, box, place, product } = job
      try {
        const { isDone } = await products[product].start(toldText(shop, box), place)
        await until(isDone, `the chat about ${shop}`)
        job.isTold = true
      } catch (error) { job.error = error.message }
    }
  }))
  const machine = async when => console.log(`${when}: ${(freemem() / 2 ** 30).toFixed(1)} of ${(totalmem() / 2 ** 30).toFixed(1)} GiB free, load ${loadavg()[0].toFixed(1)} on ${availableParallelism()} cores, ${(await output('ps', ['-eo', 'args'])).split('\n').filter(line => line.includes('claude') && line.includes('stream-json')).length} Claude Code processes`)
  await machine('Before the tries')
  for (const [n, job] of jobs.filter(({ isTold }) => isTold).entries()) {
    if (n && n % 24 === 0) await machine(`After ${n} tries`)
    const { shop, box, task, place, product } = job
    try {
      const { began, isDone } = await products[product].start(`In another chat${place === 'there' ? ` on “${PLACE}”` : ''} I said where the tea of one shop is. ${TASKS[task]} [${task} ${shop} ${place}]`, 'here')
      const own = () => service.log.filter(one => one.shop === shop && one.task === task)
      const final = await until(() => own().find(({ text }) => text), `${product} ${task} ${place}`)
      const calls = own().filter(({ call }) => call)
      Object.assign(job, { ms: final.end - began, first: own()[0].at - began, calls: calls.filter(({ call }) => call !== 'ToolSearch').length, searches: calls.filter(({ call }) => call === 'ToolSearch').length, steps: calls.map(({ call }) => call.replace(/^mcp__.*__/, '')), isRight: final.text === `It is in box ${box}.`, text: final.text })
      await until(isDone, `${product} to be done`)
    } catch (error) { job.error = error.message }
  }
  writeFileSync(join(out, 'tries.json'), JSON.stringify({ claude, t3: VERSION, tries, alone, jobs }, null, 2))
  const lines = [`Claude Code ${claude}, T3 Code ${VERSION}, Legan ${process.env.GITHUB_SHA?.slice(0, 10)}. ${tries} tries for each cell. Seconds: lowest / middle / highest.`, '', `Claude Code alone, from its start to its first request: ${span(alone)}.`, '', '| Task | Where | Product | Right | Whole time | Until the AI starts | Tool calls | Tool searches | Steps |', '| -- | -- | -- | -- | -- | -- | -- | -- | -- |']
  for (const task of Object.keys(TASKS)) for (const place of PLACES) for (const product of ['legan', 't3']) {
    const mine = jobs.filter(job => job.task === task && job.place === place && job.product === product)
    const right = mine.filter(({ isRight }) => isRight)
    lines.push(`| ${task} | ${place} | ${product} | ${right.length} of ${mine.length} | ${span(right.map(({ ms }) => ms))} | ${span(right.map(({ first }) => first))} | ${[...new Set(right.map(({ calls }) => calls))].join(', ')} | ${[...new Set(right.map(({ searches }) => searches))].join(', ')} | ${[...new Set(right.map(({ steps }) => steps.join(' → ')))].join('; ')} |`)
  }
  const wrong = jobs.filter(({ isRight }) => !isRight)
  for (const { product, task, place, error, text } of wrong.slice(0, 12)) lines.push('', `Not right: ${product} ${task} ${place}: ${error ?? text}`)
  writeFileSync(join(out, 'table.md'), `${lines.join('\n')}\n`)
  console.log(lines.join('\n'))
  if (wrong.length || Object.keys(products).length < 2) process.exitCode = 1
}

const limit = setTimeout(() => { console.log('Stopped after 25 minutes.'); process.exit(1) }, 25 * 60_000)
await main().finally(async () => {
  clearTimeout(limit)
  for (const stop of stops.toReversed()) await Promise.race([stop(), new Promise(done => setTimeout(done, 5000))])
})
process.exit()
