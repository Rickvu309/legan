import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Tx } from '../../platform/index.ts'
import { untilWaiting } from '../../platform/testing/index.ts'
import type { Mutation } from '../workspace/index.ts'
import { bench, SHARED, type Paired } from './testing/router.ts'

const GONE = 'Its project was deleted before the work started.'
const WAYS = ['follow-up', 'answer', 'rerun', 'move'] as const
type Way = (typeof WAYS)[number]
type Posted = { status: number; body: { error?: { code: string; message: string } } }

async function chatOf(way: Way, issueId: string | null) {
  const s = await bench({ router: true })
  const { accountId } = s.person
  const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop')]
  const pick = ({ machineId }: Paired) => ({ source: SHARED, machine: machineId })
  const change = (name: string, changes: readonly Omit<Mutation, 'mutationId'>[]) => s.records.mutate(accountId, 'browser', changes.map((one, at) => ({ ...one, mutationId: `${name}-${at}` }) as Mutation))
  await change('made', [
    { collection: 'projects', id: 'launch', op: 'put', data: { name: 'Launch', members: [] } },
    { collection: 'issues', id: 'A-1', op: 'put', data: { title: 'Plan', project: 'launch' } },
  ])
  const first = await s.start({ sessionId: 'talk', issueId, projectId: 'launch', pick: pick(desk) })
  const [spec] = await s.claim(desk)
  assert.equal(spec?.id, first.id)
  const says = (...events: object[]) => s.report(desk.token, first.id, spec!.leaseToken, events.map((event, at) => ({ seq: at + 2, ...event })))
  await s.report(desk.token, first.id, spec!.leaseToken, [{ seq: 1, type: 'started', sessionId: 'agent-session-1' }])
  if (way === 'answer') await says({ type: 'question', text: 'Which day?' })
  else if (way === 'follow-up') await says({ type: 'done', text: 'Ready.', files: [] })
  else if (way === 'rerun') await says({ type: 'failed', error: 'It broke.' })
  else {
    assert.equal((await s.post(`/api/runs/${first.id}/move`, { pick: pick(laptop) })).status, 200)
    await says({ type: 'stopped' })
  }
  const remove = () => change('gone', [{ collection: 'projects', id: 'launch', op: 'delete' }, ...(issueId ? [{ collection: 'issues', id: issueId, op: 'patch' as const, data: { project: null } }] : [])])
  const goOn = async (): Promise<Posted | null> => {
    if (way === 'move') return s.outbox().then(() => null)
    if (way === 'answer') return s.post(`/api/runs/${first.id}/answer`, { text: 'Sunday' })
    if (way === 'rerun') return s.post(`/api/runs/${first.id}/rerun`, {})
    return s.post('/api/runs', { sessionId: 'talk', issueId, projectId: 'launch', message: 'And then?' })
  }
  const runs = async () => (await s.platform.db.query<{ state: string; project: string | null }>('select state, project_id as project from runs_runs order by n')).rows
  return { s, accountId, first, remove, goOn, runs }
}

const holdWorkspace = (tx: Tx, place: string) => tx.query(`select pg_advisory_xact_lock(hashtextextended('workspace:' || $1, 0))`, [place])

for (const way of WAYS) {
  for (const issueId of ['A-1', null]) {
    test(`${way}: ${issueId ? 'work on an issue begins without' : 'a chat does not go on in'} a project that is deleted while it waits to start`, async () => {
      const c = await chatOf(way, issueId)
      const going: Promise<unknown>[] = []
      let sent: Promise<Posted | null> | undefined
      await c.s.platform.db.tx(async tx => {
        await holdWorkspace(tx, c.accountId)
        going.push(c.remove())
        await untilWaiting(c.s.platform, 1)
        sent = c.goOn()
        going.push(sent)
        await untilWaiting(c.s.platform, 2)
      })
      await Promise.all(going)
      const answer = await sent
      const [, ...later] = await c.runs()
      assert.deepEqual(later, issueId ? [{ state: 'queued', project: null }] : [])
      if (answer) assert.deepEqual([answer.status, answer.body.error?.code, answer.body.error?.message], issueId ? [200, undefined, undefined] : [409, 'project_gone', GONE])
      else if (!issueId) assert.match(JSON.stringify((await c.s.run(c.first.id)).moving), new RegExp(GONE))
    })

    test(`${way}: ${issueId ? 'work on an issue' : 'a chat'} goes on as before when its project was deleted long ago`, async () => {
      const c = await chatOf(way, issueId)
      await c.remove()
      const answer = await c.goOn()
      assert.deepEqual([answer?.status ?? 200, (await c.runs()).slice(1)], [200, [{ state: 'queued', project: 'launch' }]])
    })
  }
}
