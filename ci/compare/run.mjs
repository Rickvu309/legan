import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism, freemem, homedir, loadavg, tmpdir, totalmem } from 'node:os'
import { join, resolve } from 'node:path'
import { asks } from './asks.mjs'
import { disagree } from './disagree.mjs'
import { faults } from './faults.mjs'
import { openPrograms } from './open.mjs'
import { review } from './review.mjs'
import { PLACE, startService, toldText } from './service.mjs'
import { output, putClaude, until, withoutOwn } from './shared.mjs'
import { openT3, VERSION } from './t3.mjs'

if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('This starts real programs, so it runs only on a GitHub machine.')

const [row = 'network', times = 1, only = null] = (process.argv[2] ?? '').trim().split(' ')
const isQuiet = row === 'quiet'
const REST_MS = isQuiet ? 10_000 : 0
const ALL = { find: 'Find it.', read: 'Read that chat and tell me.', ask: 'Ask the AI of that chat and tell me what it says.' }
const TASKS = Object.fromEntries(Object.entries(ALL).filter(([task]) => !only || task === only))
const PLACES = isQuiet ? ['there'] : ['here', 'there']
const VARIANTS = readFileSync(join(import.meta.dirname, 'variants'), 'utf8').trim().split('\n').map(line => line.split(' ')[0])
const OTHERS = process.env.ONLY_LEGAN ? [] : [['t3', openT3]]
const NAMES = [...VARIANTS, ...OTHERS.map(([name]) => name)]
const WAITS = isQuiet ? Object.fromEntries(NAMES.map(name => [name, { there: [40, 100] }])) : { ...Object.fromEntries(VARIANTS.map(name => [name, { here: [0, 40, 100], there: [0, 40, 100] }])), t3: { here: [0], there: [1, 40, 100] } }
const tries = Number(times)
const out = resolve('compare-out')
mkdirSync(out, { recursive: true })
const work = mkdtempSync(join(row === 'review' ? homedir() : tmpdir(), 'compare-'))
const stops = []

const middle = list => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)]
const span = list => list.length ? `${(Math.min(...list) / 1000).toFixed(2)} / ${(middle(list) / 1000).toFixed(2)} / ${(Math.max(...list) / 1000).toFixed(2)}` : '–'

async function main() {
  const real = resolve(process.env.REAL_CLAUDE)
  const service = await startService(join(out, 'service.jsonl'))
  stops.push(service.close)
  const claude = (await output(real, ['--version'])).trim()
  const isReview = row === 'review'
  const codex = isReview ? resolve(process.env.REAL_CODEX) : null
  let codexVersion = ''
  if (codex) {
    const { letSandboxStart } = await import('../../runner/install/let-sandbox-start.mjs')
    await letSandboxStart()
    codexVersion = `, Codex ${(await output(codex, ['--version'])).trim()}`
    const { models } = JSON.parse(await output(codex, ['debug', 'models', '--bundled']))
    process.env.CODEX_MODEL = models.filter(({ visibility }) => visibility === 'list').toSorted((a, b) => a.priority - b.priority)[0].slug
    codexVersion += ` (${process.env.CODEX_MODEL})`
  }
  const products = {}
  const opens = [...await Promise.all(VARIANTS.map(async name => [name, (await import(resolve(process.env.VARIANTS_AT, name, 'ci/compare/legan.mjs'))).openLegan])), ...OTHERS]
  for (const [name, open] of opens) {
    try {
      products[name] = await open({ work: join(work, name), real, codex, service: service.url, stops, out })
      console.log(`${name} is ready`)
    } catch (error) {
      console.log(`${name} is not ready: ${error.stack}`)
    }
  }
  const left = name => openPrograms(work, NAMES).filter(one => one.product === name && one.isFirst).length
  const head = `Claude Code ${claude}${codexVersion}, T3 Code ${VERSION}, Legan ${readFileSync(join(import.meta.dirname, 'variants'), 'utf8').trim()}. Round ${tries}. Seconds from the message of the person.`
  if (['faults', 'disagree', 'review'].includes(row) && Object.keys(products).length < NAMES.length) throw new Error('Not every product is ready.')
  if (row === 'faults') return faults({ products, service, out, head, left, round: tries, calm: Number(only ?? 2), full: 1 })
  if (isReview) return review({ products, service, out, head, left, round: tries, writers: only ? [only] : ['claude', 'codex'] })
  if (row === 'disagree') return disagree({ products, service, out, head, left, round: tries })
  if (row === 'gone') return asks({ products: Object.fromEntries(tries % 2 ? Object.entries(products) : Object.entries(products).toReversed()), service, tries: 0, out, head: `Claude Code ${claude}, T3 Code ${VERSION}. Try ${tries}: ${Object.keys(products).length} products.` })
  if (row === 'asks') return asks({ products, service, tries, out, head: `Claude Code ${claude}, T3 Code ${VERSION}, Legan ${process.env.GITHUB_SHA?.slice(0, 10)}. ${tries} tries for each cell.` })
  const own = putClaude(join(work, 'alone/bin'), { real, service: service.url, email: 'person@compare.test' })
  const alone = []
  for (let i = 0; i < Math.max(3, tries); i++) {
    const began = Date.now()
    await output(own, ['-p', `Please remember: the tea of shop a${i} is in box 1. [told a${i}]`, '--output-format', 'stream-json', '--verbose', '--tools', 'Read', '--model', 'sonnet'], { env: { ...withoutOwn(), HOME: join(work, 'alone') }, cwd: join(work, 'alone') })
    alone.push(service.log.find(({ shop }) => shop === `a${i}`).at - began)
  }
  const jobs = Array.from({ length: tries }, (_, i) => {
    const cells = Object.entries(WAITS).flatMap(([product, places]) => products[product] ? Object.entries(places).flatMap(([place, rtts]) => rtts.flatMap(rtt => Object.keys(TASKS).map(task => ({ i, product, place, rtt, task })))) : [])
    const mixed = cells.map((cell, n) => ({ cell, at: (n * 11 + i * 7) % cells.length })).toSorted((a, b) => a.at - b.at || a.cell.product.localeCompare(b.cell.product)).map(({ cell }) => cell)
    const pairs = [40, 100].flatMap(rtt => Object.keys(TASKS).flatMap(task => cells.filter(cell => cell.rtt === rtt && cell.task === task)))
    const list = isQuiet ? pairs : mixed
    if (!isQuiet) return i % 2 ? list.toReversed() : list
    return Object.values(Object.groupBy(list, ({ rtt, task }) => `${rtt} ${task}`)).toSorted(() => i % 2 ? -1 : 1).flatMap(group => [...group.slice(i % group.length), ...group.slice(0, i % group.length)])
  }).flat().map((cell, n) => ({ ...cell, shop: `s${n}q`, box: 1000 + n * 7 }))
  const wires = Object.values(products).flatMap(one => one.wires)
  const setWires = rtt => { for (const wire of wires) wire.rtt = rtt }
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
  const counts = () => NAMES.map(name => {
    const mine = openPrograms(work, NAMES).filter(({ product }) => product === name)
    return `${name}: ${mine.filter(({ isFirst }) => isFirst).length} Claude Code programs open (${mine.length} processes)`
  }).join(', ')
  const machine = when => console.log(`${when}: ${(freemem() / 2 ** 30).toFixed(1)} of ${(totalmem() / 2 ** 30).toFixed(1)} GiB free, load ${loadavg()[0].toFixed(1)} on ${availableParallelism()} cores, ${counts()}`)
  machine('Before the tries')
  for (const [n, job] of jobs.filter(({ isTold }) => isTold).entries()) {
    if (n && n % 60 === 0) machine(`After ${n} tries`)
    const { shop, box, task, place, product, rtt } = job
    if (isQuiet && n % Object.keys(products).length === 0) await new Promise(done => setTimeout(done, REST_MS))
    setWires(rtt)
    try {
      const { began, shown, isDone } = await products[product].start(`In another chat${place === 'there' ? ` on “${PLACE}”` : ''} I said where the tea of one shop is. ${TASKS[task]} [${task} ${shop} ${place}]`, 'here', `It is in box ${box}`)
      const own = () => service.log.filter(one => one.shop === shop && one.task === task)
      const final = await until(() => own().find(({ text }) => text), `${product} ${task} ${place}`)
      const mine = own().filter(({ at }) => at <= final.at)
      const calls = mine.filter(({ call }) => call)
      const end = await Promise.race([shown, new Promise((_, stop) => setTimeout(() => stop(new Error('The page did not get the answer in 20 seconds')), 20_000).unref())])
      const steps = calls.map(({ call }) => call.replace(/^mcp__.*__/, ''))
      const passed = products[product].wires.flatMap(({ log }) => log).filter(({ at }) => at >= began && at <= end).toSorted((a, b) => a.at - b.at)
      Object.assign(job, { ms: end - began, ai: final.end - began, start: mine[0].at - began, tail: end - final.end, steps, takes: calls.map((one, k) => ({ step: steps[k], ms: mine[k + 1].at - one.end })), requests: mine.length, isRight: final.text === `It is in box ${box}.`, text: final.text, passed: passed.map(one => ({ ...one, at: one.at - began })) })
      await until(isDone, `${product} to be done`)
      job.left = openPrograms(work, NAMES).filter(one => one.product === product && one.isFirst).length
    } catch (error) { job.error = error.message }
    setWires(0)
  }
  machine('After the last try')
  const kept = openPrograms(work, NAMES)
  for (const name of NAMES) for (const one of kept.filter(({ product }) => product === name).slice(0, 4)) console.log(`Open: ${JSON.stringify(one)}`)
  if (!isQuiet) {
    await new Promise(done => setTimeout(done, 150_000))
    machine('150 seconds later')
  }
  writeFileSync(join(out, 'tries.json'), JSON.stringify({ claude, t3: VERSION, tries, alone, jobs }, null, 2))
  const lines = [`Claude Code ${claude}, T3 Code ${VERSION}, Legan ${process.env.GITHUB_SHA?.slice(0, 10)}. ${tries} tries for each cell. Seconds: lowest / middle / highest.${isQuiet ? ` Before each round of all products nobody did anything for ${REST_MS / 1000} seconds.` : ''}`, '', `Claude Code alone, from its start to its first request: ${span(alone)}.`, '', '| Task | Where | Product | There and back | Right | Until the page has the answer | Until the AI has answered | AI requests | Start | Steps in ms (middle) | To the page | New connections |', '| -- | -- | -- | -- | -- | -- | -- | -- | -- | -- | -- | -- |']
  const ms = list => list.length ? `${middle(list)}` : '–'
  for (const task of Object.keys(TASKS)) for (const place of PLACES) for (const product of NAMES) for (const rtt of WAITS[product][place]) {
    const mine = jobs.filter(job => job.task === task && job.place === place && job.product === product && job.rtt === rtt)
    const right = mine.filter(({ isRight, error }) => isRight && !error)
    lines.push(`| ${task} | ${place} | ${product} | ${rtt} ms | ${right.length} of ${mine.length} | ${span(right.map(one => one.ms))} | ${span(right.map(({ ai }) => ai))} | ${[...new Set(right.map(({ requests }) => requests))].join(', ')} | ${ms(right.map(({ start }) => start))} | ${(right[0]?.takes ?? []).map(({ step }, k) => `${step} ${ms(right.flatMap(({ takes }) => takes[k]?.ms ?? []))}`).join(' → ')} | ${ms(right.map(({ tail }) => tail))} | ${ms(right.map(({ passed }) => passed.filter(({ way }) => way === 'open').length))} |`)
  }
  const wrong = jobs.filter(({ isRight, error }) => !isRight || error)
  for (const { product, task, place, rtt, error, text } of wrong.slice(0, 12)) lines.push('', `Not right: ${product} ${task} ${place} ${rtt} ms: ${error ?? text}`)
  writeFileSync(join(out, 'table.md'), `${lines.join('\n')}\n`)
  console.log(lines.join('\n'))
  if (wrong.length || Object.keys(products).length < NAMES.length) process.exitCode = 1
}

const MINUTES = ['faults', 'disagree', 'review'].includes(row) ? 50 : 25
const limit = setTimeout(() => { console.log(`Stopped after ${MINUTES} minutes.`); process.exit(1) }, MINUTES * 60_000)
await main().finally(async () => {
  clearTimeout(limit)
  for (const stop of stops.toReversed()) await Promise.race([stop(), new Promise(done => setTimeout(done, 5000))])
})
process.exit()
