import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DONE, openIn, personText, toldText, WAYS } from './offers.mjs'
import { openAgents } from './open.mjs'
import { until } from './shared.mjs'

const RTT = 40
const REST_MS = 10_000
const MOST_MS = 240_000
const OTHER = { claude: 'codex', codex: 'claude' }
const rest = ms => new Promise(done => setTimeout(done, ms))
const seconds = ms => ms === null || ms === undefined ? null : Math.round(ms / 10) / 100
const isInputs = path => path.includes('/inputs/')

const filesIn = (root, name) => existsSync(root) ? readdirSync(root, { recursive: true, withFileTypes: true }).filter(one => one.isFile() && one.name === name).map(one => join(one.parentPath, one.name)).filter(path => !isInputs(path)) : []

export async function review({ products, service, out, head, round, left, writers }) {
  const wires = Object.values(products).flatMap(one => one.wires)
  const cells = writers.flatMap(writer => Object.keys(products).flatMap(name => (WAYS[name] ?? WAYS.legan).map(way => ({ name, way, writer, checker: OTHER[writer] }))))
  const cellsNow = Array.from({ length: Number(process.env.AGAIN ?? 1) }, () => cells).flat()
  const jobs = cellsNow.map((_, n) => cells[(n + round * 3) % cells.length]).map((cell, n) => ({ ...cell, shop: `r${round}x${n}q`, before: 0, after: 0 }))
  for (const job of jobs) {
    const { name, way, writer, checker, shop } = job
    const product = products[name]
    const of = task => service.log.filter(one => one.shop === shop && (!task || one.task === task))
    try {
      if (way === 'review') {
        const told = await product.start(toldText(shop), 'here', null, checker)
        job.before++
        await until(told.isDone, 'the chat that checks')
      }
      await rest(REST_MS)
      for (const wire of wires) wire.rtt = RTT
      const since = service.log.length
      const chat = await product.start(personText(shop, way, checker), 'here', DONE, writer)
      const end = await until(() => of('write').find(({ over }) => over), `${name} ${way} to end`, MOST_MS).catch(error => { job.error = error.message })
      const shown = await Promise.race([chat.shown.catch(() => null), rest(20_000).then(() => null)])
      await rest(3000)
      const checks = of('check').filter(({ check }) => check).map(one => one.check)
      const files = filesIn(product.root, `offer-${shop}.md`).map(path => readFileSync(path, 'utf8'))
      const file = files.at(-1) ?? ''
      const version = Number(/^Version (\d+)$/m.exec(file)?.[1])
      const last = checks.at(-1)
      const page = await chat.page().catch(error => ({ error: error.message }))
      Object.assign(job, { began: chat.began,
        said: end?.text ?? null, shownAt: shown && shown - chat.began, aiEndAt: end ? end.end - chat.began : null, checks, file,
        old: checks.filter(({ seen, newest }) => seen !== null && seen < newest).length, missing: checks.filter(({ seen }) => seen === null).length,
        requests: service.log.slice(since).filter(one => one.shop === shop).length, side: service.log.slice(since).filter(({ side }) => side).length, open: left(name), agents: openAgents(product.place ?? product.root),
        page: page.error ?? `${page.chat} | ${page.line || 'no line'} | ${page.parts.join(' | ')}`,
        isRight: files.length === 1 && !openIn(file).length && last?.seen === version && last.open === 0 && end?.text === `${DONE} ${version}. The offer is in offer-${shop}.md.` && shown !== null,
      })
      job.log = service.log.slice(since).map(one => ({ ...one, at: one.at - chat.began, end: one.end - chat.began }))
      if (!end) await chat.stop().catch(() => {})
    } catch (error) { job.error = error.stack }
    for (const wire of wires) wire.rtt = 0
    job.log ??= of()
    console.log(`${name} ${way}, ${writer} writes: ${job.error ?? (job.isRight ? `right after ${seconds(job.shownAt)} s` : 'NOT right')}, ${job.said ?? ''}`)
  }
  await rest(15_000)
  for (const name of Object.keys(products)) console.log(`15 seconds after the last one, ${name}: ${JSON.stringify(openAgents(products[name].place ?? products[name].root))}`)
  if (existsSync('/tmp/compare-marks.jsonl')) writeFileSync(join(out, 'marks.jsonl'), readFileSync('/tmp/compare-marks.jsonl'))
  writeFileSync(join(out, 'wires.json'), JSON.stringify(wires.map(({ log }) => log)))
  writeFileSync(join(out, 'review.json'), JSON.stringify(jobs, null, 2))
  const lines = [head, '', '| Product and way | Writes / checks | Right | Page has the answer | AI has answered | Checks | Old file | No file | Messages of the person before / first / after | AI requests (of them other) | Programs left open | The page at the end |', '| -- | -- | -- | -- | -- | -- | -- | -- | -- | -- | -- | -- |']
  for (const job of jobs.toSorted((a, b) => `${a.writer}${a.name}${a.way}`.localeCompare(`${b.writer}${b.name}${b.way}`))) lines.push(`| ${job.name} ${job.way} | ${job.writer} / ${job.checker} | ${job.isRight ? 'yes' : 'NO'} | ${seconds(job.shownAt) ?? 'never'} | ${seconds(job.aiEndAt) ?? 'never'} | ${job.checks?.length ?? 0} | ${job.old ?? ''} | ${job.missing ?? ''} | ${job.before} / 1 / ${job.after} | ${job.requests ?? ''} (${job.side ?? ''}) | ${job.agents ? ['claude', 'codex'].map(kind => `${job.agents.filter(one => one.kind === kind).length} ${kind}`).join(', ') : ''} | ${job.page ?? ''} |`)
  for (const job of jobs.filter(({ isRight }) => !isRight)) lines.push('', `Not right: ${job.name} ${job.way}, ${job.writer} writes. ${(job.error ?? '').slice(0, 1200)} ${(job.said ?? '').slice(0, 2500)}`, ...(job.log ?? []).slice(-8).map(one => `- ${JSON.stringify(one).slice(0, 900)}`))
  writeFileSync(join(out, 'table.md'), `${lines.join('\n')}\n`)
  console.log(lines.join('\n'))
  if (jobs.some(({ isRight }) => !isRight)) process.exitCode = 1
}
