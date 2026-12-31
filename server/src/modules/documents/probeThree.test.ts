// @ts-nocheck
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { blocksToMarkdown } from './markdown.ts'
import { ToolRefused } from '../../platform/index.ts'
import { markdownOf } from './markdownText.ts'
import { outsideSetup } from './testing/documents.ts'

test('three at once', { timeout: 1_200_000 }, async () => {
  const s = await outsideSetup()
  const { browser, accountId, runner } = s
  const reader = { workspace: accountId, person: accountId }
  const { db } = s.platform
  const { forAgents } = s.documents
  const out = [], tally = {}, said = new Set()
  const count = k => { tally[k] = (tally[k] ?? 0) + 1 }
  let made = 0
  const word = who => `${who} zq${++made}q`
  await s.newDocument(browser, 'doc', { title: 'Trang', body: [{ id: 'a', type: 'p', text: 'Một' }, { id: 'b', type: 'p', text: 'Hai' }] })
  const now = async () => { const { rev, data } = await s.doc(accountId, 'doc'); return { rev, body: data.body } }
  const person = async (wait = 0) => {
    await sleep(wait)
    const { rev, body } = await now()
    await sleep(Math.random() * 80)
    const mine = word('Người')
    const res = await s.call(browser, 'POST', '/api/documents/doc/save', { requestId: `p-${++made}`, baseRev: rev, body: [...body, { id: `i${made}`, type: 'p', text: mine }] })
    const got = await res.json()
    count(`person ${res.status} ${got.status ?? got.error?.code}`)
    if (res.status === 200) said.add(mine)
  }
  const agent = async (wait = 0) => {
    await sleep(wait)
    const { rev } = await now()
    try {
      const seen = await db.tx(tx => forAgents.open(tx, reader, 'doc', rev, async l => l))
      const text = (await markdownOf(accountId, [seen.shown])).join('')
      await sleep(Math.random() * 80)
      const mine = word('Máy')
      const draft = await forAgents.draft(reader, seen, { text: `${text}\n${mine}` })
      await db.tx(async tx => { if (!process.env.NO_HOLD) await forAgents.hold(tx, reader, 'doc'); return forAgents.change(tx, reader, { id: 'g', name: 'Codex' }, seen, draft) })
      said.add(mine); count('agent changed')
    } catch (error) { count(`agent ${error instanceof ToolRefused ? 'refused, moved on' : 'ERROR ' + String(error).slice(0, 160)}`) }
  }
  const began = Date.now()
  for (let round = 0; round < 90; round++) {
    const asked = await s.call(browser, 'POST', '/api/documents/doc/ask', { requestId: `ask-${++made}`, sessionId: `ses-${round}`, message: 'Viết thêm.', agent: 'claude' })
    if (asked.status !== 200) { count(`ask ${asked.status} ${(await asked.text()).slice(0, 100)}`); continue }
    const spec = await runner.claim()
    const { body } = await now()
    const mine = word('Legan')
    const report = `${blocksToMarkdown(body)}\n${mine}\n`
    const legan = async () => { await sleep(round % 3 === 0 ? 0 : Math.random() * 500); await runner.finish(spec, { 'report.md': report }); said.add(mine); count('legan finished') }
    const got = await Promise.allSettled([legan(), person(round % 3 === 0 ? 400 : round % 3 === 1 ? 250 : 0), agent(round % 3 === 0 ? Math.random() * 300 : round % 3 === 1 ? 0 : 200), ...(round % 2 ? [agent(Math.random() * 600), person(Math.random() * 600)] : [])])
    for (const g of got) if (g.status === 'rejected') out.push(`round ${round} ${String(g.reason).slice(0, 300)}`)
    await s.platform.outbox.drain()
    const ids = (await now()).body.map(b => b.id)
    if (new Set(ids).size !== ids.length) out.push(`round ${round} ids twice`)
  }
  const list = await s.versions(browser, 'doc')
  const kept = new Set((await now()).body.map(b => b.text))
  for (const { n, reason, agent: by } of list) { count(`version ${reason}${by ? ' of an agent' : ''}`); for (const b of (await s.version(browser, 'doc', n)).body) kept.add(b.text) }
  out.push(`ms ${Date.now() - began}; said ${said.size}; lost ${JSON.stringify([...said].filter(w => !kept.has(w)))}; versions ${list.length}; ${JSON.stringify(tally)}`)
  out.push(JSON.stringify((await db.query('select deadlocks from pg_stat_database where datname = current_database()')).rows))
  throw new Error(`REPORT\n${out.join('\n')}\nEND`)
})
