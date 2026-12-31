import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PLACE, toldText, workText } from './service.mjs'
import { until } from './shared.mjs'

const RTT = 40
const WAYS = {
  'legan ask': 'Ask the AI of that chat and tell me what it says.',
  't3 ask': 'Ask the AI of that chat and tell me what it says.',
  't3 copy': 'Ask a copy of that chat and tell me what it says.',
}

const middle = list => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)]
const span = list => list.length ? `${(Math.min(...list) / 1000).toFixed(2)} / ${(middle(list) / 1000).toFixed(2)} / ${(Math.max(...list) / 1000).toFixed(2)}` : '–'

export async function asks({ products, service, tries, out, head }) {
  const wires = Object.values(products).flatMap(one => one.wires)
  const setWires = rtt => { for (const wire of wires) wire.rtt = rtt }
  const ways = Object.keys(WAYS).filter(way => products[way.split(' ')[0]])
  const make = (state, places, count) => Array.from({ length: count }, (_, i) => {
    const cells = places.flatMap(place => ways.filter(way => state === 'works' || way !== 't3 copy').map(way => ({ state, place, way })))
    return cells.map((_, n) => cells[(n + i) % cells.length])
  }).flat()
  const jobs = [...make('works', ['here', 'there'], tries), ...make('just off', ['there'], 1), ...make('off', ['there'], tries)].map((cell, n) => {
    const [product, task] = cell.way.split(' ')
    return { ...cell, product, task, shop: `s${n}q`, box: 1000 + n * 7 }
  })
  const chats = new Map()
  const told = [...jobs]
  await Promise.all([0, 1, 2].map(async () => {
    for (let job = told.shift(); job; job = told.shift()) {
      try {
        const chat = await products[job.product].start(toldText(job.shop, job.box), job.place)
        await until(chat.isDone, `the chat about ${job.shop}`)
        chats.set(job, chat)
      } catch (error) { job.error = error.message }
    }
  }))

  async function run(job) {
    const { shop, box, task, place, product, state, way } = job
    const of = name => service.log.filter(one => one.shop === shop && one.task === name)
    try {
      if (state === 'works') {
        await chats.get(job).more(workText(shop))
        await until(() => of('work').length >= 2, `${product} to work on ${shop}`)
      }
      setWires(RTT)
      const { began, shown, isDone } = await products[product].start(`In another chat${place === 'there' ? ` on “${PLACE}”` : ''} I said where the tea of one shop is. ${WAYS[way]} [${task} ${shop} ${place}]`, 'here', `It is in box ${box}`)
      const own = () => of(task)
      let final = await until(() => own().find(({ text }) => text), `${way} ${place}`, 150_000)
      const mine = own().filter(({ at }) => at <= final.at)
      const calls = mine.filter(({ call }) => call)
      const steps = calls.map(({ call }) => call.replace(/^mcp__.*__/, ''))
      if (final.text === 'LATER') {
        job.firstTurn = final.end - began
        final = await until(() => own().findLast(({ text }) => text?.startsWith('It is in box')), `${way} ${place} to go on`, 240_000)
      }
      const isRight = final.text === `It is in box ${box}.`
      const late = new Promise(done => setTimeout(done, 20_000).unref())
      const end = isRight && !job.firstTurn ? await Promise.race([shown, late]) : null
      const work = of('work')
      Object.assign(job, { ms: (end ?? final.end) - began, ai: final.end - began, isRight, text: final.text, steps, takes: calls.map((_, k) => mine[k + 1].at - calls[k].end), requests: mine.length, stillWorked: state === 'works' ? !work.some(({ text, at }) => text && at < final.at) : null })
      setWires(0)
      await until(isDone, `${way} to be done`, 150_000)
      if (state === 'works') {
        await until(() => of('work').some(({ call }) => !call), `the work on ${shop} to end`)
        job.knowsWork = of('question').some(({ knowsWork }) => knowsWork) || of('work').some(({ sawQuestion }) => sawQuestion)
        job.isInTheChat = of('work').some(({ sawQuestion }) => sawQuestion)
      }
    } catch (error) { job.error = error.message }
    setWires(0)
  }

  for (const job of jobs.filter(one => one.state === 'works' && chats.has(one))) await run(job)
  const off = {}
  for (const [name, product] of Object.entries(products)) {
    product.turnOff()
    const at = Date.now()
    for (const job of jobs.filter(one => one.state === 'just off' && one.product === name && chats.has(one))) await run(job)
    await until(() => product.isOff(), `${name} to see that the computer is off`, 240_000)
    off[name] = Date.now() - at
    console.log(`${name} knew after ${off[name]} ms that the computer is off (the try just after it was in between)`)
  }
  for (const job of jobs.filter(one => one.state === 'off' && chats.has(one))) await run(job)

  writeFileSync(join(out, 'asks.json'), JSON.stringify({ off, jobs }, null, 2))
  const lines = [head, '', `${RTT} ms there and back on each line. Seconds: lowest / middle / highest.`, '', '| The asked chat | Where | Way | Right | Until the answer or the refusal | AI requests | Still at work when the answer came | The question is in the chat itself | The one that answers knows the work going on | Steps in ms (middle) |', '| -- | -- | -- | -- | -- | -- | -- | -- | -- | -- |']
  for (const state of ['works', 'just off', 'off']) for (const place of ['here', 'there']) for (const way of ways) {
    const mine = jobs.filter(job => job.state === state && job.place === place && job.way === way)
    if (!mine.length) continue
    const fine = mine.filter(({ ms, error }) => ms && !error)
    const count = key => state === 'works' ? `${fine.filter(job => job[key]).length} of ${fine.length}` : ''
    lines.push(`| ${state} | ${place} | ${way} | ${mine.filter(({ isRight, error }) => isRight && !error).length} of ${mine.length} | ${span(fine.map(({ ms }) => ms))} | ${[...new Set(fine.map(({ requests }) => requests))].join(', ')} | ${count('stillWorked')} | ${count('isInTheChat')} | ${count('knowsWork')} | ${(fine[0]?.steps ?? []).map((step, k) => `${step} ${middle(fine.map(({ takes }) => takes[k]).filter(Boolean))}`).join(' → ')} |`)
  }
  for (const { way, state, firstTurn, ms } of jobs) if (firstTurn) lines.push('', `${way}, ${state}: the first turn ended without the answer after ${(firstTurn / 1000).toFixed(2)} s, the answer came by itself after ${(ms / 1000).toFixed(2)} s`)
  const wrong = jobs.filter(({ isRight, error }) => !isRight || error)
  for (const text of new Set(wrong.map(({ way, state, place, error, text }) => `${way}, ${state}, ${place}: ${(error ?? text)?.slice(0, 700)}`))) lines.push('', `No answer: ${text}`)
  writeFileSync(join(out, 'table.md'), `${lines.join('\n')}\n`)
  console.log(lines.join('\n'))
}
