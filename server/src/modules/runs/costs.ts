import type { SourcePlace } from '../../../../shared/index.ts'
import { AGENT_IDS, AGENTS } from '../../platform/agents/agentList.ts'
import type { MachinesHandle } from '../machines/index.ts'

type SignIns = readonly Pick<Awaited<ReturnType<MachinesHandle['signIns']>>[number], 'id' | 'version' | 'expects'>[]
type Asked = Pick<SourcePlace, 'own' | 'custom' | 'hub' | 'guest'>

const WITH_A_PLAN: ReadonlySet<string> = new Set(['oauth_token', ...AGENT_IDS.map(id => AGENTS[id].planSignIn.method)])

export function costsMoney({ own, custom, hub, guest }: Asked, signIns: SignIns): boolean {
  if (guest) return true
  if (custom) return custom.kind === 'key'
  if (hub !== undefined) return true
  const expects = signIns.find(({ id, version }) => `${id}/${version}` === own)?.expects
  return !expects || !WITH_A_PLAN.has(expects.method) || !!expects.address
}

export const withCosts = (places: readonly SourcePlace[], signIns: SignIns): SourcePlace[] => places.map(place => ({ ...place, costs: costsMoney(place, signIns) }))
