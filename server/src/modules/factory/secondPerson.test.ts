import assert from 'node:assert/strict'
import { before, test, type TestContext } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import type { AgentId, SourceAnswer, WorkSpec } from '../../../../shared/index.ts'
import { AGENT_IDS, AGENTS } from '../../platform/agents/agentList.ts'
import { HttpError } from '../../platform/index.ts'
import type { RunView } from '../runs/index.ts'
import { REPO } from './testing/builds.ts'
import { at, NOTHING_TOLD, people, type People } from './testing/secondPerson.ts'
import { saidBy } from './testing/twoPeople.ts'

type Asks = { source: string; agent?: AgentId; machine: string; model: null; chosen?: true }
type State = { isOpen: boolean; clicked: boolean }
type Question = { agent: AgentId; named: AgentId | null; state: State; account: string }
type Told = { told: Record<string, string[]>; heard: string }
type Said = { code: string | null; more: unknown }
type Door = { asker: 'colleague' | 'person'; asksForChoice?: true; ready?: (b: People) => Promise<string>; ask: (b: People, pick: Asks, ready: string) => Promise<Said> }

const previewed = (answer: SourceAnswer): Said => ({ code: answer.refused?.reason ?? null, more: answer })

const answered = (answer: { status: number; body: object }): Said => {
  const { status, code, message } = saidBy(answer)
  return { code, more: [status, message, (answer.body as { run?: RunView }).run?.queuedReason ?? null] }
}

const started = (work: Promise<RunView>): Promise<Said> => work.then(run => ({ code: null, more: run.queuedReason }), (error: unknown) => {
  assert.ok(error instanceof HttpError, String(error))
  return { code: error.code, more: [error.status, error.message] }
})

const pressed = async ({ s }: People, order: string, pick: Asks): Promise<Said> => {
  const { press } = (await s.pressAll([order], { pick })).body
  return { code: press.refused[0]?.reason ?? null, more: [press.started.length, press.waiting.length, press.refused.map(({ text }) => text)] }
}

const BUILDS: Record<string, Door> = {
  'the preview of a build': {
    asker: 'colleague',
    asksForChoice: true,
    ask: async ({ s, workspace, colleague }, pick) => previewed(await s.inTx(tx => s.runs.resolve(workspace, { kind: 'build', repository: REPO, pick }, { tx, person: colleague }))),
  },
  'several builds at once': {
    asker: 'colleague',
    asksForChoice: true,
    ask: ({ s, workspace, colleague }, pick) => s.inTx(async tx => {
      const one = { sessionId: 'several', repository: REPO, pick }
      return previewed(await (await s.runs.holdBuilds(tx, workspace, colleague, ['several'], async () => [one])).resolve(one))
    }),
  },
  'a press of a work order that can start': { asker: 'person', ready: ({ s }) => s.add(), ask: (b, pick, order) => pressed(b, order, pick) },
  'a press of a work order that waits': { asker: 'person', ready: ({ s }) => s.add([s.id]), ask: (b, pick, order) => pressed(b, order, pick) },
  'one build': { asker: 'person', ready: ({ s }) => s.add(), ask: async ({ s }, pick, order) => answered(await s.post(`/factory/work-orders/${order}/attempts`, { pick })) },
  'the line of the build': {
    asker: 'colleague',
    ask: ({ starts, theirs, next }, pick) => {
      const order = next('order')
      const work = { action: 'build', order: `wor_${order}`, key: order, attempt: 1, title: 'Add it', repository: REPO, branch: `legan/${order}`, from: null, account: pick.source.split('/')[0], proxy: null } as WorkSpec
      return started(starts({ prompt: 'Build it.', machineId: theirs.machineId, pick, work }))
    },
  },
}

const CLOSED = { isOpen: false, clicked: true }
const STATES = [{ isOpen: true, clicked: false }, { isOpen: false, clicked: false }, { isOpen: true, clicked: true }, CLOSED]
const asksFirst = (agent: AgentId): AgentId => (AGENTS[agent].byChoice ? agent : AGENT_IDS.find(id => AGENTS[id].byChoice) ?? agent)

function asking(b: People, { asker, ready = async () => '', ask }: Door) {
  const overHttp = asker === 'person'
  const [own, other] = overHttp ? [b.s.desk, b.theirs] : [b.theirs, b.s.desk]
  let made: string | null = null
  const said = async (id: string, named: AgentId | null, { isOpen, clicked }: State) => {
    b.opens(() => true)
    made ??= await ready(b)
    b.opens(() => isOpen)
    const answer = await ask(b, { source: `${id}/1`, ...(named && { agent: named }), machine: own.machineId, model: null, ...(clicked && { chosen: true }) }, made)
    if (!answer.code) made = null
    return answer
  }
  const questions: Question[] = STATES.flatMap(state => AGENT_IDS.flatMap(agent => [null, ...(overHttp && state !== CLOSED ? [] : [asksFirst(agent)])].map(named => ({ agent, named, state, account: b.accountOf(other.machineId, agent) }))))
  return { overHttp, said, questions }
}

const about = ({ named, state }: Question) => `named: ${named}, open: ${state.isOpen}, chosen: ${state.clicked}`

async function toldBeforeBuild(b: People, door: Door): Promise<Told> {
  const { overHttp, said, questions } = asking(b, door)
  const unknowns = new Map<string, Said>()
  const codes: Record<string, number> = {}
  const aboutUnknown = async (named: AgentId | null, state: State) => {
    const key = JSON.stringify([named, state])
    const answer = unknowns.get(key) ?? await said('gone', named, state)
    if (!unknowns.has(key)) codes[answer.code ?? 'accepted'] = (codes[answer.code ?? 'accepted'] ?? 0) + 1
    unknowns.set(key, answer)
    return answer
  }
  const told: Record<string, string[]> = structuredClone(NOTHING_TOLD)
  for (const question of questions) {
    const { agent, named, state, account } = question
    const [unknown, theirs] = [await aboutUnknown(named, state), await said(account, named, state)]
    if (!isDeepStrictEqual(theirs, unknown)) told[agent]?.push(`${about(question)}: ${JSON.stringify(theirs)}, but about an unknown one ${JSON.stringify(unknown)}`)
    if (named && overHttp && !isDeepStrictEqual(unknown, await aboutUnknown(null, state))) told[agent]?.push(`${about(question)}: the agent beside the account counts over HTTP: ${JSON.stringify(unknown)}`)
  }
  return { told, heard: Object.entries(codes).map(([code, n]) => `${code} ${n}`).toSorted().join(', ') }
}

const answers = new Map<string, () => Told & { seconds: number }>()
before(() => Promise.all([true, false].map(async router => {
  const b = await people(router)
  for (const [name, door] of Object.entries(BUILDS)) {
    const from = performance.now()
    answers.set(at(router, name), await toldBeforeBuild(b, door).then(told => () => ({ ...told, seconds }), (error: unknown) => () => {
      throw error
    }))
    const seconds = (performance.now() - from) / 1000
  }
})))

function hears(t: TestContext, name: string): Told {
  const door = answers.get(name)
  assert.ok(door)
  const { told, heard, seconds } = door()
  t.diagnostic(`${name} | ${heard} | ${seconds.toFixed(1)} s`)
  return { told, heard }
}

for (const router of [true, false]) {
  for (const [name, { asksForChoice }] of Object.entries(BUILDS)) {
    test(`${at(router, name)} says the same about an account of somebody else as about an unknown one, whether an agent is open, closed, chosen or named beside it`, t => {
      const { told, heard } = hears(t, at(router, name))
      assert.deepEqual(told, NOTHING_TOLD)
      if (asksForChoice && !router) assert.match(heard, /\bagent_not_chosen \d/)
    })
  }
}
