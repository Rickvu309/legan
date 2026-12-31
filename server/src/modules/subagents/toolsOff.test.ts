import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import type { Tx } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { bench, turn, type Bench } from './testing/bench.ts'

const MISSING = 'Legan couldn’t start sub-agents or read your other chats in this turn. '
const OUTSIDE = 'Agents in this chat can’t start sub-agents or read your other chats, because it holds text from someone else and can use the web.'
const shown = async (s: Bench, spec: RunSpec) => {
  const { runs } = (await s.records.get(s.me, 'agentSessions', spec.sessionId))!.data as { runs: { id: string; toolsOff?: string }[] }
  return runs.find(run => run.id === spec.id)!.toolsOff
}
const lost = async (s: Bench, spec: RunSpec, reason: unknown = 'no_answer') => {
  await s.report(spec, [{ type: 'started', toolsOff: reason }, { type: 'done', text: 'Done.' }])
  await s.drain()
  return shown(s, spec)
}

test('a turn whose tools were missing says so in the chat, and the next one with its tools does not', async () => {
  const s = await bench()
  const main = await s.main()
  assert.ok(main.tools)
  assert.equal(await shown(s, main), undefined)
  assert.equal(await lost(s, main), `${MISSING}Claude Code on “Desk” couldn’t reach Legan’s tools when the work began. Send your message again to try once more.`)
  const next = await s.main({ sessionId: main.sessionId })
  await s.done(next)
  await s.drain()
  assert.equal(await shown(s, next), undefined)
  assert.ok((await shown(s, main))?.startsWith(MISSING))
})

test('a reason of a newer Legan on the computer does not refuse the report, and its word is not shown', async () => {
  const s = await bench()
  const text = await lost(s, await s.main(), 'brand_new_reason')
  assert.equal(text, `${MISSING}Claude Code on “Desk” worked without Legan’s tools. Try again, or choose another computer or agent.`)
  assert.equal(await lost(s, await s.main(), { odd: true }), undefined)
})

test('a computer that is too old for the tools is named with what to do', async t => {
  const { toolsFrom } = AGENTS.claude
  t.after(() => Object.assign(AGENTS.claude, { toolsFrom }))
  const s = await bench()
  Object.assign(AGENTS.claude, { toolsFrom: { ...toolsFrom, legan: '100.0.0' } })
  const main = await s.main()
  assert.equal(main.tools, undefined)
  await s.done(main)
  await s.drain()
  assert.match((await shown(s, main))!, /^Legan couldn’t start sub-agents or read your other chats in this turn\. Legan on “Desk” is too old to give Claude Code its tools\. It needs Legan 100\.0\.0 or newer\./)
})

test('no line where the tools to start sub-agents would not have been there anyway', async () => {
  const s = await bench()
  for (const more of [{ kind: 'message' }, { startedFrom: 'telegram' }] as const) assert.equal(await lost(s, await s.main(more)), undefined, JSON.stringify(more))
  const main = await s.main()
  const sub = await s.started(main.id)
  assert.equal(await lost(s, await s.works(sub.run)), undefined)
  await s.done(main)
  await s.settings({ on: false })
  assert.equal(await lost(s, await s.main()), undefined)
  await s.settings({ on: true })
  turn(s.platform, 'off')
  assert.equal(await lost(s, await s.main()), undefined)
})

test('a chat that holds text from someone else and can use the web says so at the first turn of such a stretch only', async () => {
  const s = await bench()
  await s.write('issues', 'MAIL', { title: 'Mail', description: 'Read', project: null, outside: true })
  const turnOf = async (web: boolean) => {
    const spec = await s.main({ sessionId: web ? 'with-web' : 'without-web', issueId: 'MAIL' })
    assert.deepEqual([spec.mode, spec.web], ['outside', web])
    return lost(s, spec, null)
  }
  assert.equal(await turnOf(false), undefined)
  const res = await s.app.request('/api/issues/MAIL/web', { method: 'POST', headers: s.person.headers, body: JSON.stringify({ requestId: 'c3d0c6a4-31a2-4b0f-9d8e-0f4d5b6a7c81', allowed: true }) })
  assert.equal(res.status, 200, await res.text())
  const said = [await turnOf(true), await turnOf(true), await turnOf(true)]
  assert.deepEqual(said, [OUTSIDE, undefined, undefined])
  await s.settings({ on: false })
  assert.equal(await turnOf(true), undefined)
  await s.settings({ on: true })
  assert.equal(await turnOf(true), OUTSIDE)
})

test('a run is written only when what it should have changes, and a run that is handed out again loses what no longer holds', async t => {
  const s = await bench()
  const { db } = s.platform
  const tx = db.tx.bind(db)
  let writes = 0
  t.after(() => Object.assign(db, { tx }))
  Object.assign(db, { tx: (use: (at: Tx) => Promise<unknown>) => tx(at => use(new Proxy(at, { get: (of, name) => name !== 'query' ? Reflect.get(of, name) : (text: string, values?: unknown[]) => {
    if (/ set tools_off = /.test(text)) writes++
    return of.query(text, values as never)
  } }))) })
  const again = async (id: string) => {
    s.platform.clock.advance(120_000)
    const spec = (await s.poll(s.desk)).find(run => run.id === id)
    assert.ok(spec, 'the run is handed out again')
    return spec
  }
  await s.settings({ on: false })
  const plain = await s.main()
  await s.done(await again(plain.id))
  assert.equal(writes, 0)
  await s.settings({ on: true })
  const main = await s.main()
  assert.equal(writes, 1)
  await again(main.id)
  assert.equal(writes, 1)
  await s.settings({ on: false })
  const last = await again(main.id)
  assert.equal(writes, 2)
  assert.equal(await lost(s, last), undefined)
})
