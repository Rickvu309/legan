import type { SourceAnswer, SourcePick } from '../../../../shared/index.ts'
import { isAddress } from '../../lib/accounts/accounts.ts'
import type { Original } from './keptExtras.ts'
import { modelStill, type Touched } from './pick.ts'

export function changeChoice(original: Original, { agent, model, usualModel: isUsual, machine, source }: Touched): Original {
  const before = original.pick
  const same = agent === (before?.agent ?? original.agent ?? agent)
  const kept = same && (!source || before?.source === source) && !(model && isAddress(before?.source))
  const value = model ?? (kept ? before?.model ?? original.model ?? null : null)
  const { usualModel, ...had } = before ?? {}
  const pick = kept && before ? { ...had, ...(!model && usualModel && { usualModel }) } as SourcePick : source ? { source, agent, pickedAccount: true as const } : { agent }
  return { ...original, agent, model: value, ...(machine && { machineId: machine }), pick: { ...pick, model: value, ...(model && isUsual !== undefined && { usualModel: isUsual }), ...(machine && { machine }) } }
}

export const editPick = (original: Original): SourcePick | null => original.pick ?? null

const unavailable = ({ waiting, refused }: SourceAnswer) =>
  ['sign_in', 'chosen_removed', 'source_gone', 'chosen_not_ready', 'agent_not_ready', 'hub_off'].includes(waiting?.cause ?? '') ||
  ['cannot_start', 'not_your_source', 'source_unknown', 'machine_unknown', 'machine_revoked', 'agent_unknown', 'agent_not_open'].includes(refused?.reason ?? '')

export async function resolveEdit(pick: SourcePick | null, ask: (next: SourcePick | null) => Promise<SourceAnswer>, missing = false, fallback?: Original['agent']): Promise<SourceAnswer> {
  const first = await ask(pick)
  if (!pick || !unavailable(first)) return first
  const { agent = fallback, model } = pick
  const gone = missing || first.waiting?.cause === 'chosen_removed' || ['machine_unknown', 'machine_revoked'].includes(first.refused?.reason ?? '')
  const machine = gone ? null : pick.machine ?? null
  let answer = gone && pick.machine ? await ask({ ...pick, machine }) : first
  if (!unavailable(answer)) return answer
  if (!agent) return ask(null)
  if (pick.source) answer = await ask({ agent, model: model ?? null, machine })
  if (!unavailable(answer)) return answer
  if (model) answer = await ask({ agent, machine })
  return unavailable(answer) && !machine ? ask(null) : answer
}

export function forSending(original: Original, chosen: SourceAnswer['chosen']): Original {
  const { pick } = original
  if (!pick || !chosen) return original
  const { source, machine, model, hubAccount } = chosen
  let next = pick
  if (pick.source && source && (pick.source !== source || (pick.account && hubAccount && pick.account !== hubAccount))) {
    const { account: _account, pickedAccount: _picked, ...kept } = pick
    next = { ...kept, source, ...(pick.account && hubAccount && { account: hubAccount }) }
  }
  if (pick.machine && machine && pick.machine !== machine) next = { ...next, machine }
  if (pick.model && model && pick.model !== model) next = { ...next, model, usualModel: true }
  if (next === pick) return original
  return { ...original, pick: next, ...(next.machine !== pick.machine && { machineId: next.machine }), ...(next.model !== pick.model && { model: next.model }) }
}

export type EditPreview = { original: Original; problem: string | null; retry?: () => void }

export function previewOf(original: Original, { chosen, refused }: SourceAnswer, target: Parameters<typeof modelStill>[0], known: boolean, retry?: () => void): EditPreview {
  const sent = !original.pick && known && chosen ? { ...original, model: chosen.model } : forSending(original, chosen)
  const agent = sent.agent ?? sent.pick?.agent
  const model = sent.model ?? sent.pick?.model
  if (!known && retry) return { original: sent, problem: 'Legan couldn’t check the account. Checking again. Please try once more.', retry }
  const problem = known ? refused?.text ?? null : 'Legan is checking which account to use. Press Send again in a moment.'
  if (!sent.pick?.model || !model || modelStill(target, agent, model)) return { original: sent, problem }
  return { original: { ...sent, model: null, ...(sent.pick && { pick: { ...sent.pick, model: null } }) }, problem }
}
