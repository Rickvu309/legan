import type { AgentId, TestAgentRun, TestCase, TestPlanItem, TestRun, WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { AGENTS, NEEDS, can, firstAble } from '../../../lib/agent/computer.ts'
import { proofOf } from '../caseLinks.ts'
import { isRefusal, refusalOf } from '../kit/refusal.ts'
import { stageIs } from '../kit/stages.ts'
import { accountOptions, computerOptions, explain, type Facts } from '../target/target.ts'
import { casesIn, resultIn, type Results } from './model.ts'

const ACTIVE: ReadonlySet<TestAgentRun['state']> = new Set(['queued', 'planning', 'running', 'stopping'])

export const isActive = ({ state }: Pick<TestAgentRun, 'state'>): boolean => ACTIVE.has(state)

type Cases = ReadonlyMap<string, TestCase>

const byCommand = (run: TestRun, cases: Cases, results: Results): string[] => casesIn(run, results).filter(id => {
  const testCase = cases.get(id)
  return !!testCase && !testCase.archivedAt && proofOf(testCase) === 'command'
})

export const agentCases = (run: TestRun, cases: Cases, results: Results): string[] => byCommand(run, cases, results).filter(id => {
  const result = resultIn(results, run.id, id)
  return !result || !!result.agent
})

const MAX_AT_ONCE = 20

export type Ask = { count: number; total: number; reason: string | null }

export function askOf(run: TestRun, cases: Cases, results: Results): Ask | null {
  if (!run.attempt || run.completedAt || run.archivedAt || (run.agentRun && isActive(run.agentRun))) return null
  const total = casesIn(run, results).length
  const count = Math.min(agentCases(run, cases, results).length, MAX_AT_ONCE)
  if (count) return { count, total, reason: null }
  return total && !byCommand(run, cases, results).length ? { count, total, reason: 'The agent only runs test cases whose proof is a command.' } : null
}

type Built = Pick<WorkAttempt, 'repository' | 'target'>

const testerOf = (setForBuilds: AgentId | null, builtBy: AgentId): AgentId => [setForBuilds, builtBy].find(agent => can(agent, NEEDS.test!)) ?? firstAble(NEEDS.test!)

export function cantRun(facts: Facts, { repository, target: { machine, agent } }: Built, order: Pick<WorkOrder, 'key' | 'stage'>, setForBuilds: AgentId | null = null): string | null {
  if (stageIs(order.stage, 'beingBuilt')) return `${order.key} is being built. Wait for that build to end.`
  if (facts.failed) return explain('unchecked').says
  if (!facts.answer) return 'Legan is still checking your computers.'
  const computer = computerOptions(facts, repository).find(one => one.computer.id === machine)
  if (!computer) return null
  if (computer.blocked) return computer.blocked.says
  const tester = testerOf(setForBuilds, agent)
  const accounts = accountOptions(facts, machine).filter(({ account }) => account.machine === machine && account.agent === tester)
  if (accounts.some(one => !one.blocked)) return null
  return accounts[0]?.blocked?.says ?? `The agent needs a ${AGENTS[tester].label} account on ${computer.computer.name}.`
}

export const recordedBy = (run: string, agentRun: Pick<TestAgentRun, 'run' | 'cases'>, results: Results): number =>
  agentRun.cases.filter(id => results.history(id).some(one => one.run === run && one.agent?.run === agentRun.run)).length

const counted = (n: number): string => `${n} ${n === 1 ? 'result' : 'results'}`

export function stateText({ state, machineName, cases, reason, note }: TestAgentRun, done: number, ended: string): string {
  switch (state) {
    case 'queued': return [`The agent is waiting for ${machineName}.`, reason, note].filter(Boolean).join(' ')
    case 'planning': return `The agent is choosing the commands on ${machineName}.`
    case 'running': return `The agent is testing on ${machineName}. ${done} of ${cases.length} done.`
    case 'stopping': return 'The agent is stopping.'
    case 'ended': return `The agent finished ${ended} with ${counted(done)}.`
    case 'stopped': return reason ? `The agent stopped ${ended} after ${counted(done)}. ${reason}` : `The agent was stopped ${ended} after ${counted(done)}.`
    case 'failed': return `The agent couldn’t test. ${reason ?? 'Try again.'}`
  }
}

export function plannedFor(run: TestRun, testCase: string, results: Results): TestPlanItem | null {
  const { agentRun } = run
  if (!agentRun || !isActive(agentRun)) return null
  if (results.history(testCase).some(one => one.run === run.id && one.agent?.run === agentRun.run)) return null
  return agentRun.plan?.find(one => one.case === testCase) ?? null
}

const STOP_WITHIN_MS = 30_000

export async function stopAfterEnd(agent: TestRun['agentRun'], stop: () => Promise<TestRun>, tell: (message: string) => void, currentRun: () => TestRun | undefined): Promise<void> {
  if (!agent || !isActive(agent) || agent.state === 'stopping') return
  const stillTesting = (now: TestRun['agentRun']) => now?.run === agent.run && isActive(now) && now.state !== 'stopping'
  const missing = (error?: unknown) => refusalOf(error, 'The agent may still be testing.')
  let warned = false
  const warn = (reason: string) => {
    if (warned) return
    const current = currentRun()
    if (!current || !stillTesting(current.agentRun)) return
    warned = true
    tell(`${reason} Open ${current.key} and try Stop again.`)
  }
  const timer = setTimeout(() => warn(missing()), STOP_WITHIN_MS)
  try {
    const { agentRun } = await stop()
    if (stillTesting(agentRun)) warn('The agent hasn’t stopped yet.')
  } catch (error) {
    warn(isRefusal(error) ? `Couldn’t stop the agent. ${refusalOf(error)}` : missing(error))
  } finally {
    clearTimeout(timer)
  }
}
