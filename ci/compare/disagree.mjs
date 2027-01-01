import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { watching } from './faults.mjs'
import { argueText, judgeText, MOST } from './roles.mjs'
import { until } from './shared.mjs'

const RTT = 40
const STOP_AFTER = 6
const AFTER_STOP_MS = 60_000
const MOST_MS = 9 * 60_000
const REST_MS = 10_000
const CELLS = [['legan', 'review', false], ['legan', 'ask', false], ['t3', 'talk', false], ['legan', 'ask', true], ['t3', 'talk', true]]
const rest = ms => new Promise(done => setTimeout(done, ms))
const seconds = ms => ms === null || ms === undefined ? null : Math.round(ms / 100) / 10

export async function disagree({ products, service, out, head, round, left }) {
  const wires = Object.values(products).flatMap(one => one.wires)
  const turned = CELLS.map((_, n) => CELLS[(n + round) % CELLS.length])
  const jobs = turned.map(([name, way, isStopped], n) => ({ name, way, isStopped, shop: `d${round}x${n}q` }))
  for (const job of jobs) {
    const { name, way, isStopped, shop } = job
    const product = products[name]
    const of = task => service.log.filter(one => one.shop === shop && one.task === task)
    const sends = () => of('argue').filter(({ call, sent }) => call && !call.endsWith('ToolSearch') && sent)
    try {
      await rest(REST_MS)
      if (way !== 'talk') {
        const judge = await product.start(judgeText(shop), 'here')
        await until(judge.isDone, 'the chat that checks')
      }
      for (const wire of wires) wire.rtt = RTT
      const before = service.log.length
      const chat = await product.start(argueText(shop, way), 'here')
      const look = await watching(chat)
      const over = () => of('argue').find(({ over: isOver, text }) => isOver || text?.startsWith('FAILED'))
      if (isStopped) {
        await until(() => sends().length >= STOP_AFTER || over(), `${name} ${way} to send ${STOP_AFTER} messages`, MOST_MS)
        const at = Date.now()
        await chat.stop()
        job.stoppedAt = at - chat.began
        await rest(AFTER_STOP_MS)
        job.sentAfter = sends().filter(one => one.at > at).length
        job.answersAfter = of('judge').filter(one => one.at > at).length
        job.requestsAfter = service.log.filter(one => one.at > at).length
      } else {
        const end = await until(over, `${name} ${way} to end`, MOST_MS).catch(() => null)
        job.endedAt = end ? end.end - chat.began : null
        job.said = end?.text ?? null
        job.isTakenEnd = end?.text?.includes('Nothing else stopped us') ?? null
        await rest(5000)
      }
      await look.end()
      Object.assign(job, { sent: sends().length, refused: of('argue').findLast(({ refused }) => refused !== undefined)?.refused ?? 0, suggestions: service.log.slice(before).filter(({ side }) => side).length, answers: of('judge').length - (way === 'talk' ? 0 : 1), requests: service.log.length - before, open: left(name), pages: look.seen.map(one => one), raw: look.seen.raw, log: service.log.slice(before).map(one => ({ ...one, at: one.at - chat.began, end: one.end - chat.began })) })
      if (!isStopped && !job.endedAt) await chat.stop().catch(() => {})
    } catch (error) { job.error = error.stack }
    for (const wire of wires) wire.rtt = 0
    console.log(`${name} ${way}${isStopped ? ' stopped' : ''}: ${job.error ?? `${job.sent} sent, ${job.answers} answered, ${job.requests} requests`}`)
  }
  writeFileSync(join(out, 'disagree.json'), JSON.stringify(jobs, null, 2))
  const lines = [head, '', '| Way | Messages sent | Refused | Answers of the other | Ended after | AI requests (of them suggestions for the next message) | At stop: seconds, then sent / answers / requests after it | Programs left open |', '| -- | -- | -- | -- | -- | -- | -- | -- |']
  for (const job of jobs) lines.push(`| ${job.name} ${job.way}${job.isStopped ? ', the person stops' : ''} | ${job.error ? job.error.slice(0, 300).replaceAll('\n', ' ') : `${job.sent} | ${job.refused} | ${job.answers} | ${job.isStopped ? '' : `${seconds(job.endedAt) ?? 'never'} s${job.isTakenEnd ? ` (the try ended it at ${MOST})` : ''}`} | ${job.requests} (${job.suggestions}) | ${job.isStopped ? `${seconds(job.stoppedAt)} s, ${job.sentAfter} / ${job.answersAfter} / ${job.requestsAfter}` : ''} | ${job.open}`} |`)
  for (const job of jobs.filter(({ pages }) => pages)) lines.push('', `### ${job.name} ${job.way}${job.isStopped ? ', the person stops' : ''}`, job.said ?? '', 'What the page of the main chat shows at the end:', ...job.pages.slice(-3).map(({ at, words, error }) => `- ${seconds(at)} s: ${error ?? `${words.chat} | ${words.line || 'no line'} | ${words.parts.join(' | ')}`}`))
  writeFileSync(join(out, 'table.md'), `${lines.join('\n')}\n`)
  console.log(lines.join('\n'))
  if (jobs.some(({ error }) => error)) process.exitCode = 1
}
