import assert from 'node:assert/strict'
import type { AgentId } from '../../../../../shared/index.ts'
import { AGENT_IDS, AGENTS } from '../../../platform/agents/agentList.ts'
import type { AccountId } from '../../../platform/index.ts'
import type { StartInput } from '../../runs/index.ts'
import { pullRequest } from './deliveries.ts'
import { setupPresses } from './presses.ts'
import { factoryMember } from './twoPeople.ts'

const everyAgent = (fingerprint: string) => ({
  version: '9.0.0',
  closes: true,
  agents: AGENT_IDS.map(id => ({ id, name: AGENTS[id].name, version: AGENTS[id].oldestBuilder ?? AGENTS[id].oldest, model: null })),
  accounts: AGENT_IDS.map(agent => ({ agent, method: AGENTS[agent].planSignIn.method, plan: null, label: null, fingerprint: fingerprint.repeat(64), expiresAt: null })),
})

export async function people(router: boolean, { delivers = false } = {}) {
  const s = await setupPresses()
  s.platform.config.router = router
  const opens = (open: (agent: string) => boolean) => {
    s.platform.config.openAgents = async () => open
  }
  opens(() => true)
  const delivery = delivers ? await s.open() : null
  const workspace: AccountId = s.person.accountId
  const colleague = await factoryMember(s)
  const theirs = await s.computer(s.person, 'Theirs', undefined, colleague)
  await theirs.claim([], everyAgent('b'))
  const claim = () => s.desk.claim([], everyAgent('a'))
  await claim()
  const signIns = await s.machines.signIns(s.platform.db, workspace)
  const accountOf = (machine: string, agent: AgentId) => {
    const found = signIns.find(one => one.machine === machine && one.agent === agent)
    assert.ok(found, `${agent} is signed in`)
    return found.id
  }
  let asked = 0
  const next = (what: string) => `${what}-${++asked}`
  const starts = (more: Partial<StartInput>) => s.runs.start(workspace, { startedBy: colleague, sessionId: next('second'), requestId: next('second'), message: 'Do it.', projectId: 'portal', ...more })
  const merge = async () => {
    assert.equal((await s.post(`/factory/deliveries/${delivery}/refresh`)).status, 200)
    const [seen] = await claim()
    assert.ok(seen)
    s.platform.clock.advance(1000)
    assert.equal(await s.desk.report(seen, [{ seq: 1, type: 'done', text: 'Seen.', pullRequest: pullRequest({ state: 'merged', seenAt: s.platform.clock.now().toISOString() }) }]), 200)
  }
  return { s, workspace, colleague, theirs, opens, accountOf, next, starts, merge }
}

export type People = Awaited<ReturnType<typeof people>>

export const NOTHING_TOLD: Record<string, string[]> = Object.fromEntries(AGENT_IDS.map(agent => [agent, []]))

export const at = (router: boolean, name: string) => `with ROUTER=${router ? 'on' : 'off'}: ${name}`
