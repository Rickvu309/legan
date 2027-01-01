import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PLACE } from './service.mjs'
import { NUMBER_TEXT, trioText } from './roles.mjs'
import { until } from './shared.mjs'

const RTT = 40
const OFF_MS = 6 * 60_000
const BACK_MS = 6 * 60_000
const LOOK_MS = 1000
const PERSON_MS = 30_000
const REST_MS = 10_000
const QUIET_END_MS = 20_000
const PARTS = ['A', 'B', 'C']
const rest = ms => new Promise(done => setTimeout(done, ms))
const seconds = ms => ms === null || ms === undefined ? null : Math.round(ms / 100) / 10

export async function watching(chat) {
  const seen = []
  const replies = []
  const waiting = new Map()
  let isOver = false
  const look = async () => {
    try {
      const { raw, asksPerson = [], ...words } = await chat.page()
      for (const run of asksPerson) {
        if (!waiting.has(run)) waiting.set(run, Date.now())
        if (Date.now() - waiting.get(run) < PERSON_MS || replies.some(one => one.run === run)) continue
        const reply = { run, at: Date.now() - chat.began }
        replies.push(reply)
        await chat.reply(run, NUMBER_TEXT).catch(error => { reply.error = error.message })
      }
      if (JSON.stringify(words) !== JSON.stringify(seen.at(-1)?.words)) seen.push({ at: Date.now() - chat.began, words })
      seen.raw = raw
    } catch (error) { if (seen.at(-1)?.error !== error.message) seen.push({ at: Date.now() - chat.began, error: error.message }) }
  }
  const loop = (async () => { while (!isOver) { await look(); await rest(LOOK_MS) } })()
  return { seen, replies, async end() { isOver = true; await loop; await look() } }
}

export async function faults({ products, service, out, head, round, calm, full, left }) {
  const wires = Object.values(products).flatMap(one => one.wires)
  const names = round % 2 ? Object.keys(products) : Object.keys(products).toReversed()
  const cells = [...Array.from({ length: calm }, (_, i) => ['calm', i]), ...Array.from({ length: full }, (_, i) => ['faults', i])]
  const jobs = cells.flatMap(([cell, i]) => names.map(name => ({ cell, name, shop: `${cell[0]}${round}x${i}${name.slice(0, 2)}` })))
  for (const job of jobs) {
    const of = part => service.log.filter(one => one.shop === job.shop && (part ? one.part === part : one.task === 'trio'))
    const product = products[job.name]
    try {
      await rest(REST_MS)
      for (const wire of wires) wire.rtt = RTT
      const chat = await product.start(trioText(job.shop, PLACE), 'here')
      const look = await watching(chat)
      const since = at => at - chat.began
      const hasC = () => of().find(({ text }) => text?.includes('C is done: 12 shelves'))
      if (job.cell === 'faults') {
        await until(() => of('C').some(({ done }) => done >= 2), `${job.name} to work on C`)
        const offAt = Date.now()
        job.ended = product.turnOff()
        job.offAt = since(offAt)
        await rest(OFF_MS)
        product.turnOn()
        job.backAt = since(Date.now())
        console.log(`${job.name} ${job.cell}: the computer is back`)
        await until(hasC, 'the result of C', BACK_MS).catch(() => {})
      } else await until(hasC, 'the result of C', 180_000).catch(() => {})
      await rest(QUIET_END_MS)
      await look.end()
      const main = of()
      const told = main.filter(({ text, classes }) => text && classes)
      Object.assign(job, {
        pages: look.seen.map(one => one), replies: look.replies, raw: look.seen.raw,
        reports: told.map(({ end, classes, text }) => ({ at: since(end), classes, text })),
        wrong: main.filter(({ text }) => text?.startsWith('FAILED')).map(({ text }) => text),
        askedAgain: main.filter(({ input }) => JSON.stringify(input ?? '').includes('start this work again')).length,
        starts: Object.fromEntries(PARTS.map(part => [part, of(part).filter(({ done, heard }) => part === 'C' ? !done : heard.some(text => text.includes('[part '))).length])),
        ends: Object.fromEntries(PARTS.map(part => [part, of(part).filter(({ text }) => text?.startsWith(`${part} is done`)).length])),
        cAfterBack: of('C').filter(({ at }) => job.backAt && since(at) > job.backAt).length,
        requests: service.log.filter(({ shop }) => shop === job.shop).length,
        open: left(job.name),
        log: service.log.filter(({ shop }) => shop === job.shop).map(one => ({ ...one, at: since(one.at), end: since(one.end) })),
      })
      const allTold = job.reports.find(({ classes }) => PARTS.every(part => classes[part] !== 'no news' && classes[part] !== 'asks'))
      job.allToldAt = allTold?.at ?? null
      job.allTold = allTold?.classes ?? null
      job.cAt = job.reports.find(({ text }) => text.includes('C is done: 12 shelves'))?.at ?? null
      await chat.stop().catch(() => {})
    } catch (error) { job.error = error.stack }
    for (const wire of wires) wire.rtt = 0
    console.log(`${job.name} ${job.cell}: ${job.error ?? `all three told after ${seconds(job.allToldAt)} s as ${JSON.stringify(job.allTold)}, the result of C after ${seconds(job.cAt)} s`}`)
  }
  writeFileSync(join(out, 'faults.json'), JSON.stringify(jobs, null, 2))
  const lines = [head, '', `| Cell | Product | Off at | Back at | All three told at | As | C’s result at | Starts A/B/C | Ends A/B/C | Main asked C again | Messages of the person after the first | AI requests | Programs left open |`, '| -- | -- | -- | -- | -- | -- | -- | -- | -- | -- | -- | -- | -- |']
  for (const job of jobs) lines.push(job.error ? `| ${job.cell} | ${job.name} | ${job.error.slice(0, 300).replaceAll('\n', ' ')} |` : `| ${job.cell} | ${job.name} | ${seconds(job.offAt) ?? ''} | ${seconds(job.backAt) ?? ''} | ${seconds(job.allToldAt) ?? 'never'} | ${job.allTold ? PARTS.map(part => `${part} ${job.allTold[part]}`).join(', ') : ''} | ${seconds(job.cAt) ?? 'never'} | ${PARTS.map(part => job.starts[part]).join('/')} | ${PARTS.map(part => job.ends[part]).join('/')} | ${job.askedAgain} | ${job.replies.map(({ at, error }) => `${seconds(at)} s${error ? ` refused: ${error.slice(0, 200)}` : ''}`).join(', ') || 0} | ${job.requests} | ${job.open} |`)
  for (const job of jobs.filter(({ reports }) => reports)) {
    lines.push('', `### ${job.cell} ${job.name}`, ...job.wrong, 'What the main chat said:', ...job.reports.map(({ at, text }) => `- ${seconds(at)} s: ${text}`), 'What the page of the main chat shows:', ...job.pages.map(({ at, words, error }) => `- ${seconds(at)} s: ${error ?? `${words.chat} | ${words.line || 'no line'} | ${words.parts.join(' | ')}`}`))
  }
  writeFileSync(join(out, 'table.md'), `${lines.join('\n')}\n`)
  console.log(lines.join('\n'))
  if (jobs.some(({ error }) => error)) process.exitCode = 1
}
