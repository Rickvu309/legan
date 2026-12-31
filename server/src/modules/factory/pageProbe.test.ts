import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setupPresses } from './testing/presses.ts'
import type { RunSpec } from '../machines/index.ts'
import type { RunId } from '../../platform/index.ts'

const tidy = (value: unknown) => JSON.stringify(value)?.replaceAll(/\b([a-z]{3,4})_[A-Za-z0-9_-]{8,}/g, '$1#').replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'T')
const heard: string[] = []
const say = (...parts: unknown[]) => void heard.push(parts.map(part => typeof part === 'string' ? part : tidy(part)).join(' | '))
type Bench = Awaited<ReturnType<typeof setupPresses>>

const STATES = ['queued', 'claimed', 'running', 'waiting_input', 'answered', 'lost', 'failed', 'done', 'line', 'canceled'] as const
const ACTIONS = ['cancel', 'stop-all', 'leave-line'] as const

async function made(s: Bench, state: (typeof STATES)[number]): Promise<{ id: string; spec: RunSpec | undefined }> {
  const id = await s.add(state === 'line' ? [s.id] : [])
  assert.equal((await s.pressAll([id])).status, 200)
  if (state === 'queued' || state === 'line') return { id, spec: undefined }
  if (state === 'canceled') {
    await s.post(`/factory/work-orders/${id}/cancel`)
    return { id, spec: undefined }
  }
  const [spec] = await s.desk.claim()
  assert.ok(spec)
  if (state === 'claimed') return { id, spec }
  if (state === 'done') await s.done(spec)
  else if (state === 'failed') await s.desk.report(spec, [{ seq: 1, type: 'failed', error: 'Broke.' }])
  else if (state === 'waiting_input' || state === 'answered') await s.desk.report(spec, [{ seq: 1, type: 'question', text: 'Which?' }])
  else await s.desk.report(spec, [{ seq: 1, type: 'started' }])
  if (state === 'answered') assert.equal((await s.settle(s.call(s.person, 'POST', `/runs/${spec.id}/answer`, { requestId: 'answer', text: 'One.' }))).status, 200)
  if (state === 'lost') await s.lose()
  return { id, spec }
}

const view = async (s: Bench, id: string) => {
  const { data } = await s.orderOf(id)
  const attempt = await s.attemptOf(id)
  const run = attempt && await s.runs.get(s.person.accountId, attempt.run as RunId)
  return { stage: data.stage, line: data.line ?? null, attempts: data.attempts, attempt: attempt && [attempt.state, attempt.reason, attempt.error], run: run && [run.state, run.stopRequested, run.reason] }
}

for (const state of STATES) for (const action of ACTIONS) test(`${state} ${action}`, async () => {
  const s = await setupPresses()
  const { id, spec } = await made(s, state)
  const path = action === 'stop-all' ? '/factory/projects/portal/stop-all' : `/factory/work-orders/${id}/${action}`
  const act = (requestId: string) => s.call<Record<string, unknown>>(s.person, 'POST', path, { requestId })
  const told = ({ status, body }: Awaited<ReturnType<typeof act>>) => [status, body.error ?? (body['workOrder'] ? { stage: (body['workOrder'] as { stage: string }).stage, line: (body['workOrder'] as { line?: unknown }).line ?? null } : { stopped: (body['stopped'] as string[]).length, removed: (body['removed'] as string[]).length })]
  const name = `${state} ${action}`
  say(name, 'first', told(await act('one')))
  say(name, 'before drain', await view(s, id))
  await s.platform.outbox.drain()
  say(name, 'after drain', await view(s, id))
  say(name, 'same id', told(await act('one')))
  say(name, 'other id', told(await s.settle(act('two'))))
  say(name, 'then', await view(s, id))
  if (spec && state !== 'done' && state !== 'failed') {
    const sent = await s.desk.report(spec, [{ seq: 2, type: 'done', text: 'Done.', evidence: { ...(await import('./testing/builds.ts')).evidence({ branch: spec.work?.action === 'build' ? spec.work.branch ?? '' : '' }) } }])
    say(name, 'computer reports done', sent, await view(s, id))
  }
  const claims = await s.desk.claim()
  say(name, 'claimed after', claims.length)
  const reopened = await s.post<{ workOrder: { stage: string } }>(`/factory/work-orders/${id}/reopen`)
  say(name, 'reopen', reopened.status, await view(s, id))
  const again = await s.pressAll([id])
  say(name, 'press again', again.status, (again.body as { press?: { started: string[]; waiting: string[]; refused: { reason: string; text: string }[] } }).press ? { started: again.body.press.started.length, waiting: again.body.press.waiting.length, refused: again.body.press.refused.map(({ reason, text }) => [reason, text]) } : again.body)
  say(name, 'late same id', told(await s.settle(act('one'))))
  const { data } = await s.orderOf(id)
  const last = await s.attemptOf(id, data.attempts)
  say(name, 'end', data.stage, data.attempts, last?.state ?? null)
})

test('refusals and their order', async () => {
  const s = await setupPresses()
  const id = await s.add()
  const routes = { attempts: `/factory/work-orders/${id}/attempts`, badOrder: '/factory/work-orders/no%20id/attempts', none: '/factory/work-orders/wor_none/attempts', leave: '/factory/work-orders/wor_none/leave-line', cancel: '/factory/work-orders/wor_none/cancel', stopAll: '/factory/projects/none/stop-all', goOn: '/factory/holds/hld_none/go-on', checks: '/factory/attempts/att_none/checks', tries: '/factory/checks', presses: '/factory/presses' }
  const bodies: Record<string, unknown> = { empty: {}, number: { requestId: 7 }, fine: { requestId: 'fine' }, full: { requestId: 'full', project: 'portal', orders: ['wor_none'], machine: s.desk.machineId, repository: 'x', pick: s.pick }, badPick: { requestId: 'bad', project: 'portal', orders: [id], pick: 7 } }
  const all = async (when: string) => {
    for (const [name, path] of Object.entries(routes)) for (const [body, sent] of Object.entries(bodies)) {
      if (name === 'attempts' && body === 'full') continue
      const { status, body: answer } = await s.settle(s.call(s.person, 'POST', path, sent))
      say('refusal', when, name, body, status, (answer as { error?: unknown }).error ?? Object.keys(answer as object))
    }
  }
  await all('on')
  await s.turn(s.person, false)
  await all('off')
})

test('many at once', async () => {
  const s = await setupPresses()
  const ids: string[] = []
  for (let i = 0; i < 8; i++) ids.push(await s.add())
  await s.call(s.person, 'PUT', `/machines/${s.desk.machineId}/at-once`, { atOnce: 8 })
  const bad: Record<string, number> = {}
  const note = (what: string) => { bad[what] = (bad[what] ?? 0) + 1 }
  const ask = async (name: string, path: string) => {
    const { status, body } = await s.call<{ error?: { code: string } }>(s.person, 'POST', path, { requestId: `${name}-${Math.random()}`, project: 'portal', pick: s.pick, anyway: true, orders: ids })
    if (status >= 500) note(`${name} ${status} ${body.error?.code}`)
  }
  const work = async () => {
    try {
      for (const spec of await s.desk.claim()) {
        const kind = Math.floor(Math.random() * 3)
        const res = await s.desk.report(spec, [{ seq: 1, type: 'started' }, ...(kind === 0 ? [{ seq: 2, type: 'question', text: 'Which?' }] : kind === 1 ? [{ seq: 2, type: 'failed', error: 'Broke.' }] : [])])
        if (res >= 500) note(`report ${res}`)
        if (kind === 0) {
          const { status } = await s.call(s.person, 'POST', `/runs/${spec.id}/answer`, { requestId: `a-${spec.id}`, text: 'One.' })
          if (status >= 500) note(`answer ${status}`)
        }
      }
    } catch (error) { note(`claim ${String(error).slice(0, 200)}`) }
  }
  for (let round = 0; round < 30; round++) {
    await Promise.all([
      ask('press', '/factory/presses'), work(), ask('stop-all', '/factory/projects/portal/stop-all'), work(),
      ...ids.map((id, i) => ask((round + i) % 3 ? 'reopen' : 'cancel', `/factory/work-orders/${id}/${(round + i) % 3 ? 'reopen' : 'cancel'}`)), work(),
    ])
  }
  for (const id of ids) await ask('cancel', `/factory/work-orders/${id}/cancel`)
  await s.platform.outbox.drain()
  await s.platform.outbox.drain()
  const rows: string[] = []
  for (const id of ids) {
    const { data } = await s.orderOf(id)
    for (let n = 1; n <= data.attempts; n++) {
      const attempt = await s.attemptOf(id, n)
      const run = attempt && await s.runs.get(s.person.accountId, attempt.run as RunId)
      if (run && ['queued', 'running', 'waiting_input'].includes(run.state)) rows.push(`${data.stage} ${run.state} asked to stop ${run.stopRequested}`)
    }
  }
  const faults = s.platform.logs.filter(line => /deadlock|40P01|too long|timeout/i.test(JSON.stringify(line)))
  say('stress', bad, 'left live after a cancel of all', rows, 'lock faults', faults.length, tidy(faults.slice(0, 2)) ?? '')
})

test('shows what was seen', () => {
  const by = Map.groupBy(heard, line => line.split(' | ').slice(0, line.startsWith('refusal') ? 3 : 1).join(' | '))
  process.stdout.write([...by].map(([name, lines]) => `PROBE ${name} :: ${lines.map(line => line.slice(name.length + 3)).join(' ;; ')}\n`).join(''))
  assert.fail('shown')
})
