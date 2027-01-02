import assert from 'node:assert/strict'
import type { OrderEntry, SourcePick, WorkSpec } from '../../../../../shared/index.ts'
import { HttpError, type MachineId, type RunId } from '../../../platform/index.ts'
import { orderBench, PAID, WORK, WORK_LABEL } from './order.ts'
import { account, MARK, REPO } from './router.ts'

const GONE = `claude/mark/${'9'.repeat(64)}`
const FREE = account('claude', MARK, { label: WORK_LABEL })
export const COSTS = account('claude', MARK, { label: WORK_LABEL, address: { host: 'ai.example.net', custom: false } })

export async function lone(signIn: object) {
  const s = await orderBench({ signIn })
  const one = await s.keyOf(s.desktop, 'claude')
  assert.ok((await s.request('DELETE', `/api/machines/${s.desktop.machineId}/accounts/${one.id}`, { headers: s.person.headers })).ok)
  await s.tell(s.desktop, { accounts: [] })
  let n = 0
  const orderIs = async (list: OrderEntry[] | null, more: object = {}) => {
    const [answer] = await s.records.mutate(s.person.accountId, 'server:runs', [{ mutationId: `runs:money-${++n}`, op: 'put', collection: 'settings', id: 'computer', data: { agent: 'claude', models: {}, order: list ? { claude: [...list, { source: GONE }] } : {}, ...more } }])
    assert.equal(answer?.status, 'applied', JSON.stringify(answer))
  }
  return { ...s, orderIs }
}
type Lone = Awaited<ReturnType<typeof lone>>

export const MONEY = {
  'free': { signIn: FREE, before: [], after: [], may: true },
  'costs money': { signIn: COSTS, before: [], after: [], may: false },
  'costs money, with a yes': { signIn: COSTS, before: [{ source: WORK, paid: { at: PAID } }], after: [{ source: WORK, paid: { at: PAID } }], may: true },
  'costs money, and the yes is taken back while it waits': { signIn: COSTS, before: [{ source: WORK, paid: { at: PAID } }], after: [], may: false },
}

const PICKS = {
  'nothing': () => null,
  'the program': () => ({ agent: 'claude' }),
  'the computer': (s: Lone) => ({ agent: 'claude', machine: s.laptop.machineId }),
  'the computer, and the page filled in the account': (s: Lone) => ({ source: WORK, machine: s.laptop.machineId }),
  'the account': () => ({ source: WORK, pickedAccount: true }),
} satisfies Record<string, (s: Lone) => SourcePick | null>

const NEEDS_YES = /yes to (its|the) cost/

type Asked = { name: string; n: number; pick: SourcePick | null }

async function chat(s: Lone, { name, n, pick }: Asked): Promise<RunId> {
  return (await s.start({ sessionId: name, requestId: `${name}-${n}`, pick })).id
}

export async function work(s: Lone, { name, n, pick }: Asked, kind: 'build' | 'test'): Promise<RunId> {
  const me = s.person.accountId
  const { chosen, refused } = await s.runs.resolve(me, { kind, sessionId: name, repository: REPO, pick, ...(kind === 'test' && { machine: s.laptop.machineId }) }, { person: me })
  if (!chosen?.account) throw new HttpError(409, refused?.reason ?? 'none', refused?.text ?? '')
  const about = { order: name, key: 'WO-1', attempt: n, repository: REPO, account: chosen.account, proxy: null }
  const spec: WorkSpec = kind === 'build' ? { action: 'build', title: 'x', branch: `legan/${n}`, from: null, ...about } : { action: 'test', testRun: 'one', commit: 'c'.repeat(40), cases: ['one'], ...about }
  return (await s.runs.start(me, { sessionId: name, requestId: `${name}-${n}`, message: 'Go', prompt: 'Go', startedBy: me, machineId: s.laptop.machineId as MachineId, pick, work: spec })).id
}

const build = (s: Lone, asked: Asked) => work(s, asked, 'build')

async function done(s: Lone, id: RunId, last?: object): Promise<void> {
  const job = (await s.beat(s.laptop)).find(one => one.id === id)
  assert.ok(job, `${id} was not sent: ${(await s.run(id)).queuedReason}`)
  await s.finish(s.laptop, id, job.leaseToken, last)
}

type Road = { ready: (s: Lone, asked: Asked) => Promise<RunId | null>; go: (s: Lone, asked: Asked, before: RunId | null) => Promise<RunId>; earlier: (s: Lone, asked: Asked) => Promise<RunId> }
const handedOut = (start: Road['earlier']): Road => ({
  earlier: start,
  ready: async (s, asked) => {
    const id = await start(s, asked)
    assert.deepEqual((await s.beat(s.laptop)).map(one => one.id), [id])
    return id
  },
  go: async (_s, _asked, before) => before!,
})
const ROADS = {
  'a chat': { earlier: chat, ready: async () => null, go: chat },
  'a build': { earlier: build, ready: async () => null, go: build },
  'the answer to a build': {
    earlier: build,
    ready: async (s, asked) => {
      const id = await build(s, asked)
      await done(s, id, { type: 'question', text: 'Which one?' })
      return id
    },
    go: async (s, { name }, before) => {
      const { body } = await s.post(`/api/runs/${before}/answer`, { requestId: `${name}-answer`, text: 'The first.' })
      assert.ok(body.run, JSON.stringify(body))
      return body.run.id
    },
  },
  'a chat that is handed out again': handedOut(chat),
  'a build that is handed out again': handedOut(build),
} satisfies Record<string, Road>

export async function isSent(s: Lone, start: () => Promise<RunId>, takeBack: () => Promise<unknown>): Promise<boolean> {
  let id: RunId
  try {
    id = await start()
  } catch (error) {
    if (!(error instanceof HttpError) || error.code !== 'cannot_start') throw error
    assert.match(error.message, NEEDS_YES)
    return false
  }
  await takeBack()
  await s.settled()
  const job = (await s.beat(s.laptop)).find(one => one.id === id)
  if (job) await s.finish(s.laptop, id, job.leaseToken)
  else {
    await s.settled()
    const run = await s.run(id)
    assert.equal(run.state, 'queued')
    assert.match(run.queuedReason ?? '', NEEDS_YES)
    await s.runs.stop(s.person.accountId, run.id)
  }
  return !!job
}

type Cell = [name: string, check: () => Promise<void>]

export const tableOf = (...roads: (keyof typeof ROADS)[]): Cell[] => roads.flatMap(road => Object.entries(MONEY).map(([money, { signIn, before, after, may }]): Cell => {
  const { earlier, ready, go }: Road = ROADS[road]
  return [`${road} at the default account, which is “${money}”: only a yes or the person’s own pick of the account spends`, async () => {
    const s = await lone(signIn)
    for (const [picked, pick] of Object.entries(PICKS)) for (const times of [1, 2, 3]) {
      const name = `${Object.keys(PICKS).indexOf(picked)}-${times}`
      const asked = (n: number): Asked => ({ name, n, pick: n === 1 ? pick(s) : null })
      await s.orderIs(null)
      for (let n = 1; n < times; n++) await done(s, await earlier(s, asked(n)))
      const prepared = await ready(s, asked(times))
      await s.orderIs(before)
      const sent = await isSent(s, () => go(s, asked(times), prepared), () => s.orderIs(after))
      assert.equal(sent, may || picked === 'the account', `picked ${picked}, time ${times}`)
    }
  }]
}))
