import type { SourceAnswer, SourcePick } from '../../../../shared/index.ts'
import { isAddress } from '../../lib/accounts/accounts.ts'
import type { Original } from './keptExtras.ts'
import { modelStill, type Touched } from './pick.ts'

export function changeChoice(original: Original, { agent, model, machine, source }: Touched): Original {
  const before = original.pick
  const same = agent === (before?.agent ?? original.agent ?? agent)
  const kept = same && (!source || before?.source === source) && !(model && isAddress(before?.source))
  const value = model ?? (kept ? before?.model ?? original.model ?? null : null)
  const pick = kept && before ? before : source ? { source, agent, pickedAccount: true as const } : { agent }
  return { ...original, agent, model: value, ...(machine && { machineId: machine }), pick: { ...pick, model: value, ...(machine && { machine }) } }
}

export function editPick(original: Original, fallback?: Original['agent']): SourcePick | null {
  const { pick, model, machineId } = original
  const agent = original.agent ?? pick?.agent ?? (model || machineId || pick ? fallback : undefined)
  const base = pick ?? (agent && { agent })
  if (!base) return null
  return { ...base, ...(agent && { agent }), model: model ?? pick?.model ?? null, machine: machineId ?? pick?.machine ?? null }
}

const unavailable = ({ waiting, refused }: SourceAnswer) =>
  ['sign_in', 'chosen_removed', 'source_gone', 'chosen_not_ready', 'agent_not_ready', 'hub_off'].includes(waiting?.cause ?? '') ||
  ['cannot_start', 'not_your_source', 'source_unknown', 'machine_unknown', 'machine_revoked', 'agent_unknown', 'agent_not_open'].includes(refused?.reason ?? '')

export async function resolveEdit(pick: SourcePick, ask: (next: SourcePick | null) => Promise<SourceAnswer>, missing = false): Promise<SourceAnswer> {
  const { agent, model, machine } = pick
  const first = await ask(pick)
  if (!unavailable(first)) return first
  if (!agent) return ask(null)
  const same = { agent, model: model ?? null, machine: machine ?? null }
  let answer = pick.source ? await ask(same) : first
  if (!unavailable(answer)) return answer
  if (model) answer = await ask({ agent, machine: machine ?? null })
  if (!unavailable(answer)) return answer
  if (machine && (missing || answer.waiting?.cause === 'chosen_removed' || ['machine_unknown', 'machine_revoked'].includes(answer.refused?.reason ?? ''))) {
    answer = await ask({ agent, model: model ?? null })
  }
  return unavailable(answer) && (!machine || missing) ? ask(null) : answer
}

export function forSending(original: Original, chosen: SourceAnswer['chosen']): Original {
  if (!chosen?.agent) return original
  const { agent, source, machine, model, hubAccount } = chosen
  const machineId = machine ?? original.machineId ?? original.pick?.machine ?? null
  const same = source && original.pick?.source === source && (hubAccount === undefined || original.pick.account === hubAccount)
  const base = same ? original.pick : source ? { source, ...(hubAccount && { account: hubAccount }) } : {}
  return { ...original, agent, model, machineId, pick: { ...base, agent, model, machine: machineId } }
}

export type EditPreview = { original: Original; problem: string | null; retry?: () => void }

export function previewOf(original: Original, { chosen, refused }: SourceAnswer, target: Parameters<typeof modelStill>[0], known: boolean, retry?: () => void): EditPreview {
  const sent = forSending(original, chosen)
  const agent = sent.agent ?? sent.pick?.agent
  const model = sent.model ?? sent.pick?.model
  if (!known && retry) return { original: sent, problem: 'Legan couldn’t check the account. Checking again. Please try once more.', retry }
  const problem = known ? refused?.text ?? null : 'Legan is checking which account to use. Try again in a moment.'
  if (!model || modelStill(target, agent, model)) return { original: sent, problem }
  return { original: { ...sent, model: null, ...(sent.pick && { pick: { ...sent.pick, model: null } }) }, problem }
}
