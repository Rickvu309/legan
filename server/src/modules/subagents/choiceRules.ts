import type { RunsHandle } from '../runs/index.ts'
import { FOR_SUBAGENTS, type ForWork } from './forWork.ts'

export type Choices = Awaited<ReturnType<RunsHandle['choices']>>

export type Access = { ownSource: string | null; usual: string | null; not: readonly string[]; work?: ForWork }
type AgentChoice = Choices[number]['agents'][number]
type State = AgentChoice['state']
type OfTheAgent = 'agent_not_open' | 'agent_not_chosen' | 'outside_text'

export const OF_THE_AGENT: Record<OfTheAgent, string> = {
  agent_not_open: 'Legan has not opened it to this person.',
  agent_not_chosen: 'it works only for people who chose it themselves, and this person has not. They can choose it for a chat in Legan first.',
  outside_text: 'this chat holds a file or text from someone else, and Legan does not give that to this agent yet.',
}

const NOT_NOW = 'it can’t be used now'
export const AT_THE_COMPUTER: Record<Exclude<State, 'ready' | OfTheAgent>, string> = {
  offline: 'the computer is offline',
  paused: 'the computer is paused',
  agent_missing: 'not installed there',
  agent_not_ready: 'not ready there yet',
  agent_outdated: 'too old there, so the person has to update it',
  runner_outdated: 'Legan is too old there, so the person has to update it',
  windows: 'Legan can’t keep its work inside a folder on Windows yet',
  signed_out: 'signed out there',
  expired: 'its sign-in there has expired',
  changed: 'another account is signed in there now, so the person has to connect it in Legan',
  disconnected: 'the person turned it off, and can turn it on in Router',
  hub_off: 'the hub does not answer',
  hub_limit: 'the limit on this hub is reached',
  source_removed: 'it was removed from this computer',
  source_off: 'the person turned it off, and can turn it on in Router',
  sources_off: 'Legan does not use own addresses at the moment',
  key_refused: 'its key was refused, so the person has to give it a new one there',
  company_settings: 'company settings there do not allow it',
  no_place: NOT_NOW,
  no_repository: NOT_NOW,
  not_shared: NOT_NOW,
  choose: NOT_NOW,
  only_by_choice: NOT_NOW,
  not_in_order: NOT_NOW,
  no_model: 'the model is not there',
  personal_plan: 'the owner’s personal plan can only run their work, and an Admin can add an AI address with an API key or a local model',
  rests: 'every account in the order of this person has reached its limit',
}

export const isOfTheAgent = (state: State): state is OfTheAgent => Object.hasOwn(OF_THE_AGENT, state)

export const time = (at: string): string => `${at.slice(0, 16).replace('T', ' ')} UTC`

export function whyNot(choice: AgentChoice, { ownSource, usual, not, work: { many } = FOR_SUBAGENTS }: Access): string | null {
  const { state, source, own, costs, fullUntil } = choice
  const isOne = (key: string | null) => key !== null && (key === source || key === own)
  if (isOfTheAgent(state)) return OF_THE_AGENT[state]
  if (state !== 'ready') return AT_THE_COMPUTER[state]
  if (not.some(isOne)) return `the person turned it off for ${many}, so one uses it only when their own message names it`
  if (costs && !isOne(ownSource) && !isOne(usual)) return `the person has not allowed it for ${many}`
  return fullUntil ? `its plan limit is reached until ${time(fullUntil)}` : null
}
