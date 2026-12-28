import assert from 'node:assert/strict'
import { LATEST_RUNNER_VERSION, type RunSpec } from '../../machines/index.ts'
import { CLOSES, setupAgent } from './agent.ts'
import { REPO } from './builds.ts'

export type Marks = { path: string; mark: string }[]

export const COMMIT = 'a'.repeat(40)
export const MARKS: Marks = [{ path: 'src/job.mjs', mark: 'there' }, { path: 'src/quiet.mjs', mark: 'new' }, { path: 'src/gone.mjs', mark: 'not_found' }]
export const PLAN = 'Change src/job.mjs, add src/quiet.mjs (new) and read src/gone.mjs.'
export const READS = { ...CLOSES, version: LATEST_RUNNER_VERSION }

const last = (files: Marks | null, type: string) => [{ seq: 2, type, text: 'Look at it.', ...(files && { read: { files } }) }]

export async function setupReading() {
  const t = await setupAgent()
  assert.equal((await t.sync(t.person, { mutationId: 'repository', collection: 'projects', id: 'portal', op: 'patch', data: { repository: REPO } }))?.status, 'applied')
  const ask = async (more: Record<string, unknown> = {}) => {
    const spec = await t.start(more, READS)
    assert.deepEqual(spec.read, { repository: REPO })
    await t.desk.report(spec, [{ seq: 1, type: 'started', sessionId: 'agent-session-1', read: { commit: COMMIT } }])
    return spec
  }
  const send = async ({ id, leaseToken }: Pick<RunSpec, 'id' | 'leaseToken'>, what: string, body: object = {}) =>
    t.request(`/api/runner/runs/${id}/${what}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t.desk.token}` }, body: JSON.stringify({ leaseToken, ...body }) })
  const names = async (spec: Pick<RunSpec, 'id' | 'leaseToken'>) => {
    const res = await send(spec, 'names')
    return { status: res.status, body: (await res.json()) as { files?: { path: string; isNew: boolean }[] } }
  }
  const end = (spec: RunSpec, files: Marks | null, type = 'done') => t.desk.report(spec, last(files, type))
  const tell = async (spec: RunSpec, events: object[]) => (await send(spec, 'events', { events })).status
  const tellEnd = (spec: RunSpec, files: Marks | null) => tell(spec, last(files, 'done'))
  return { ...t, ask, names, end, tell, tellEnd }
}
