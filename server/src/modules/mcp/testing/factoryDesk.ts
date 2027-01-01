import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { TestContext } from 'node:test'
import type { WorkEvidence } from '../../../../../shared/index.ts'
import type { AccountId, FileId } from '../../../platform/index.ts'
import { decks } from '../../decks/index.ts'
import { documents, type DocumentsHandle } from '../../documents/index.ts'
import { factory, type FactoryHandle } from '../../factory/index.ts'
import type { Built } from '../../factory/testing/builtFrom.ts'
import { identity } from '../../identity/index.ts'
import { files, type FilesHandle } from '../../files/index.ts'
import { grants } from '../../grants/index.ts'
import { needs } from '../../needs/index.ts'
import { runs } from '../../runs/index.ts'
import { workspace } from '../../workspace/index.ts'
import { factoryKinds } from '../kinds/factory.ts'
import { officeKinds } from '../kinds/office.ts'
import { runKinds } from '../kinds/runs.ts'
import { waitingKinds } from '../kinds/waiting.ts'
import { createServed, type Served } from '../served.ts'
import { decideTools } from '../tools/decide.ts'
import { findTools } from '../tools/find.ts'
import { planTools } from '../tools/plan.ts'
import { removeTools } from '../tools/remove.ts'
import { suggestTools } from '../tools/suggest.ts'
import { waitTools } from '../tools/wait.ts'
import type { Parts } from '../types.ts'
import { bench } from './bench.ts'
import { readsOf } from './office.ts'

type Data = Record<string, unknown>

const REPO = 'github.com/kestrel/client-portal'
export const AT = '2026-12-10T08:00:00.000Z'
const HEAD = 'b'.repeat(40)
export const CRITERIA = [{ id: 'c1', text: 'A client gets one reminder.' }, { id: 'c2', text: 'Nobody gets two.' }]
export const words = (text: string) => [{ id: 'b1', type: 'p', text }]

export const evidence = (more: Partial<WorkEvidence> = {}): WorkEvidence => ({
  repository: REPO, base: 'a'.repeat(40), head: HEAD, branch: 'legan/wo-1-attempt-1', files: [{ path: 'src/remind.ts', change: 'added', added: 12, removed: 0 }], patch: null, patchTruncated: false, redacted: false,
  checks: [{ name: 'Unit tests', command: 'npm test', status: 'passed', exitCode: 0, durationMs: 900, log: null }], ...more,
})

export async function factoryDesk(t: TestContext, { studio, markdown, through = parts => parts }: { studio?: Built; markdown?: DocumentsHandle['markdown']; through?: (parts: Parts) => Parts } = {}) {
  let line: FactoryHandle | undefined
  let served: Served | undefined
  let stored: FilesHandle | undefined
  const outside = AsyncLocalStorage.snapshot()
  const halfway = { reached: async () => {} }
  const reaching = <T extends object>(acts: T) => Object.fromEntries(Object.entries(acts).map(([name, act]) => [name, async (...given: never[]) => {
    await outside(() => halfway.reached())
    return (act as (...asked: never[]) => Promise<unknown>)(...given)
  }])) as T
  const b = await bench(t, {
    ...(studio && { platform: studio.platform }),
    modules: [needs],
    tools(platform, use) {
      served = createServed(platform, use(grants))
      stored = use(files)
      line = use(factory)
      const parts = through({ platform, identity: use(identity), records: use(workspace), files: stored, documents: { ...use(documents), ...(markdown && { markdown }) }, runs: use(runs), decks: use(decks), factory: { ...line, reviews: reaching(line.reviews), plan: reaching(line.plan), suggest: reaching(line.suggest) }, needs: use(needs), served } as unknown as Parts)
      const kinds = [officeKinds, factoryKinds, runKinds, waitingKinds].flatMap(one => one(parts))
      return [...findTools({ platform, kinds }), ...waitTools({ ...parts, kinds }), ...planTools(parts), ...suggestTools(parts), ...decideTools(parts), ...removeTools(parts)]
    },
  })
  assert.ok(served && stored && line)
  const { c, records } = b
  const [memory, store, { read: reads, suggest }] = [served, stored, line]
  const owner = studio ? { workspace: studio.person.accountId, person: studio.person.accountId } : await c.person()
  const place = owner.workspace
  c.platform.mayBuild(place, true)
  b.runs.search.openFor('all')
  let n = 0
  const turn = (enabled: boolean) => b.put(place, [['storeValues', 'settings', { value: { features: { factory: { enabled } } } }]])
  if (!studio) await turn(true)
  await b.put(place, ['launch', 'later'].map(id => ['projects', id, { name: `The ${id}`, team: null, members: [] }]))

  const page = async (path: string, body: Data, status = 200) => {
    const answer = await c.visit(owner, 'POST', `/factory${path}`, { requestId: `page-${++n}`, ...body })
    assert.equal(answer.status, status, JSON.stringify(answer.body))
    return answer.body
  }
  const save = async (op: 'put' | 'patch', collection: string, id: string, data: Data) => {
    const [result] = await records.mutate<string>(place, 'server:factory', [{ mutationId: `factory:${++n}`, collection, id, op, data }])
    assert.equal(result?.status, 'applied', JSON.stringify(result))
  }
  const full = await b.connect(owner)
  const near = await b.connect(owner, { projects: ['launch'] })
  const readOne = async (id: string, from?: string, { use } = full) => readsOf(await use('read', { ids: [id], ...(from && { from }) }))[0]!

  const plan = async (project: string, { body = words('Remind the client.') }: { body?: Data[] } = {}) => {
    const { requirement } = await page('/requirements', { project, title: `Requirement of ${project}`, body, criteria: CRITERIA })
    const { blueprint } = await page('/blueprints', { project, title: `Blueprint of ${project}`, body, requirements: [requirement.id] })
    const marks: Data = {}
    for (const { id } of [requirement, blueprint]) marks[id] = (await readOne(id))['mark']
    await page(`/blueprints/${blueprint.id}/approve`, { marks })
    const { workOrder: order } = await page('/work-orders', { project, blueprint: blueprint.id, title: `Order of ${project}`, body, outOfScope: 'The letter.', criteria: CRITERIA, repository: REPO })
    return { requirement, blueprint, order }
  }
  const upload = async (text: string): Promise<FileId> => (await store.put(place, { name: 'change.patch', body: new TextEncoder().encode(text), source: 'upload', uploader: place })).id
  const build = async (project: string, order: { id: string; title: string; key: string }, { state = 'done', shown = evidence(), session = `ses-${order.id}` }: { state?: string; shown?: WorkEvidence | null; session?: string } = {}) => {
    const attempt = `${order.id}:1`
    await save('put', 'workAttempts', attempt, {
      id: attempt, order: order.id, project, n: 1, run: '', session, state, title: order.title, outOfScope: '', criteria: CRITERIA, pins: null,
      target: { machine: 'm1', machineName: 'Desk', account: 'a1', accountLabel: '', accountMachine: 'm1', accountMachineName: 'Desk', agent: 'claude', model: null },
      repository: REPO, checks: [{ name: 'Unit tests', command: 'npm test' }, { name: 'Lint', command: 'npm run lint' }], feedback: [], builtOn: null, evidence: shown, summary: 'Added the reminder.', error: null, reason: null, review: null, startedAt: AT, endedAt: AT,
    })
    await save('patch', 'workOrders', order.id, { attempts: 1, latestAttempt: attempt, stage: state === 'done' ? 'review' : 'needs_input' })
    return attempt
  }
  const finish = async (order: { id: string }, project: string) => {
    const [review, delivery] = [`rvw_${project}`, `dlv_${project}`]
    await save('put', 'workReviews', review, {
      id: review, order: order.id, attempt: `${order.id}:1`, n: 1, decision: 'accepted', findings: [], note: 'Looks right.', criteria: [{ id: 'c1', verdict: 'met' }, { id: 'c2', verdict: 'unclear', note: 'Not shown.' }],
      unproved: [{ kind: 'criterion', id: 'c2', text: CRITERIA[1]!.text, verdict: 'unclear' }], proposal: null, guidance: null, at: AT, by: place,
    })
    await save('patch', 'workAttempts', `${order.id}:1`, { review })
    await save('put', 'workDeliveries', delivery, {
      id: delivery, order: order.id, attempt: `${order.id}:1`, n: 1, run: '', state: 'delivered', repository: REPO, branch: 'legan/wo-1-attempt-1', head: HEAD,
      pullRequest: { url: `https://github.com/kestrel/client-portal/pull/${project}`, number: 7, title: `Pull request of ${project}`, branch: 'legan/wo-1-attempt-1', head: HEAD, state: 'open', seenAt: AT }, error: null, reason: null, startedAt: AT, endedAt: AT,
    })
    await save('patch', 'workOrders', order.id, { stage: 'delivered', acceptedAttempt: `${order.id}:1`, latestDelivery: delivery })
    return { review, delivery }
  }
  const chat = async (session: string, more: Data = {}) => (await b.runs.start(place as AccountId, { sessionId: session, agent: 'claude', message: 'Plan the picnic', startedBy: owner.person, ...more })).id
  const textMark = async (kind: Parameters<typeof reads.textMark>[2], id: string) => {
    const mark = await c.db.tx(tx => reads.textMark(tx, { ...owner, agent: { id: full.id, name: 'Stand-in' } }, kind, id))
    assert.ok(mark)
    return mark
  }
  return { ...b, halfway, owner, place, served: memory, reads, suggest, textMark, turn, page, save, full, near, readOne, plan, upload, build, finish, chat }
}
