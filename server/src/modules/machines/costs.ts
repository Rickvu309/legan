import type { SourcePlace } from '../../../../shared/index.ts'
import { AGENT_IDS, AGENTS } from '../../platform/agents/agentList.ts'
import type { SignInNow } from './accounts.ts'
import { holds } from './sources.ts'

const WITH_A_PLAN: ReadonlySet<string> = new Set(['oauth_token', ...AGENT_IDS.map(id => AGENTS[id].planSignIn.method)])

export function costsMoney({ own, custom, hub, hubRuns, guest }: SourcePlace, signIns: readonly SignInNow[]): boolean {
  if (custom) return custom.kind === 'key'
  if (guest || hub !== undefined) return !!guest || hubRuns !== 'local'
  const held = signIns.filter(signIn => holds(signIn, own))
  return !held.length || held.some(({ expects }) => !WITH_A_PLAN.has(expects?.method ?? ''))
}
