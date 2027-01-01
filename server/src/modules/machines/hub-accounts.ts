import type { Context } from 'hono'
import type { AgentAccount, AgentId, HeldAccount, HeldState, HeldWindow, HubAccount, HubHolds, HubReport, PlansLeft } from '../../../../shared/index.ts'
import { AGENT_IDS, AGENTS, isAgent } from '../../platform/agents/agentList.ts'
import { parseId, type Env, type MachineId } from '../../platform/index.ts'
import type { PageAgents } from '../../platform/pageAgents/pageAgents.ts'
import { FORM_OF } from './hubCosts.ts'
import { closed, notFound, type Hubs } from './hubs.ts'
import type { createPlansLeft } from './left.ts'
import type { Part, PartContext } from './parts.ts'
import { fullAsBefore, isWholePlan, type createRests } from './rests.ts'
import { PLAN_SIGN_INS, usesPlan } from './sources.ts'
import type { Computer } from './store.ts'
import { privatePersonSql } from './management.ts'
import { detailsBelongTo } from './audience.ts'

type Reader = Awaited<ReturnType<PartContext['requireReader']>>
type SignIn = Omit<AgentAccount, 'id'>
type Row = { id: string; machine_id: MachineId; shown: SignIn }

const STILL_WORKS: ReadonlySet<string | undefined> = new Set([undefined, 'signed_out', 'unchecked'])

const SAID: Record<AgentAccount['state'], HeldState> = { ready: 'ready', signed_out: 'ended', expired: 'expired', changed: 'changed', disconnected: 'disconnected', unknown: 'not_ready' }

function signInState(computer: Computer, { agent, state }: SignIn, rests: boolean): HeldState {
  if (state === 'disconnected') return state
  if (computer.status !== 'online') return 'unknown'
  const program = computer.agents.find(({ id }) => id === agent)
  if (!program) return 'missing'
  if (!STILL_WORKS.has(program.problem)) return 'not_ready'
  if (state !== 'ready') return SAID[state]
  return computer.pausedAt ? 'paused' : rests ? 'limit' : 'ready'
}

const windowsOf = ({ plans }: PlansLeft, source: string | undefined): HeldWindow[] =>
  (plans.find(plan => plan.source === source)?.windows ?? []).map(({ window, used, resetsAt, reportedAt }) => ({ name: window, leftPercent: 100 - used, resetsAt, reportedAt, ...(!isWholePlan(window) && { someModels: true as const }) }))

const planName = (agent: AgentId): string => AGENTS[agent].planSignIn.label.replace(/ account$/, '')

function fromSignIn(computer: Computer, { id, shown }: Row, others: readonly { computer: Computer; shown: SignIn }[], left: PlansLeft, isFull: (source: string) => boolean): HeldAccount {
  const { agent, method, label, plan, source, address } = shown
  const subscription = usesPlan({ method, address })
  const windows = subscription ? windowsOf(left, source) : []
  return {
    id, agent, plan, windows,
    kind: subscription ? 'subscription' : 'key',
    name: subscription ? planName(agent) : label,
    who: label.includes('@') ? label : null,
    source: source ?? null,
    alsoOn: others.filter(other => other.shown.source === source && signInState(other.computer, other.shown, false) === 'ready').map(other => other.computer.name),
    renews: PLAN_SIGN_INS.has(method) ? 'sign_in' : 'key',
    state: signInState(computer, shown, subscription && !!source && isFull(source)),
  }
}

const fromHub = (computer: Computer, { id, label, kind, form, on }: HubAccount): HeldAccount => ({
  id, kind, name: label, who: null, plan: null, source: null, alsoOn: [], renews: 'key', windows: [],
  agent: AGENT_IDS.find(agent => FORM_OF[AGENTS[agent].protocol] === form) ?? null,
  state: !on ? 'off' : computer.status === 'online' ? 'ready' : 'unknown',
})

export function createHubAccounts({ platform, computer: find, requireReader }: PartContext, { open }: Pick<Hubs, 'open'>, plansLeft: ReturnType<typeof createPlansLeft>, restsOf: ReturnType<typeof createRests>, pageFor: (c: Context<Env>, reader: Reader) => Promise<PageAgents>): Part {
  const { db, clock } = platform

  async function holds({ workspace: accountId, person }: Reader, asked: string, page: PageAgents): Promise<HubHolds> {
    const machineId = parseId('mach', asked)
    const computer = machineId && await find(accountId, machineId)
    if (!computer || !detailsBelongTo(computer, person)) throw notFound()
    const [{ rows: [hub] }, { rows }, left] = await Promise.all([
      db.query<{ report: HubReport | null }>('select report from machines_hubs where machine_id = $1', [machineId]),
      db.query<Row>(
        `select a.id, a.machine_id, a.shown from machines_accounts a join machines_computers c on c.id = a.machine_id
         where a.account_id = $1 and ${privatePersonSql('c')} = $2 and c.revoked_at is null and a.shown is not null order by a.machine_id`,
        [accountId, person],
      ),
      plansLeft(accountId, person, page.knows),
    ])
    const [rests, now] = [await restsOf(db, accountId, person, left), clock.now()]
    const isFull = (source: string) => rests.has(source) || fullAsBefore(left, source, now)
    const known = rows.filter(({ shown }) => isAgent(shown.agent) && page.knows(shown.agent))
    const signIns = AGENT_IDS.flatMap(agent => known.filter(row => row.machine_id === machineId && row.shown.agent === agent))
    const alike = known.filter(row => row.machine_id !== machineId && signIns.some(({ shown }) => shown.source === row.shown.source))
    const others = (await Promise.all(alike.map(async ({ machine_id, shown }) => ({ computer: await find(accountId, machine_id), shown })))).flatMap(({ computer: one, shown }) => (one ? [{ computer: one, shown }] : []))
    return {
      accounts: [...signIns.map(row => fromSignIn(computer, row, others, left, isFull)), ...(hub?.report?.accounts ?? []).map(account => fromHub(computer, account))],
      shares: !!computer.proxy,
    }
  }

  return {
    routes(app) {
      app.get('/machines/:id/hub/accounts', async c => {
        const reader = await requireReader(c)
        if (!open(reader.workspace)) throw closed()
        return c.json(await holds(reader, c.req.param('id'), await pageFor(c, reader)))
      })
    },
  }
}
