import type { AgentId, HubAccount, HubBecause, HubSource, PlanLimit } from '../../../../shared/index.ts'
import { AGENT_NAME } from '../agent/agentSession.ts'

const HUB_SOURCE = /^(claude|codex)\/hub\/./

export const hubSource = (agent: AgentId, machine: string): HubSource => `${agent}/hub/${machine}`

export const isHubSource = (source: string | null | undefined): source is HubSource => HUB_SOURCE.test(source ?? '')

export const throughHub = (label: string | null): string => `through ${label ?? 'the hub'}`

export const capital = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

const servesClaude = ({ on, form }: HubAccount): boolean => on && form === 'anthropic'

export function hubPrice(accounts: readonly HubAccount[], name: string): string | null {
  const usable = accounts.filter(servesClaude)
  const keys = usable.filter(account => account.kind === 'key').length
  if (!keys) return usable.length ? `${capital(name)} uses a local model.` : null
  return keys === usable.length ? `${capital(name)} uses an API key, so your provider charges per use.` : `When ${name} uses an API key, your provider charges per use.`
}

type StandIn = { because: HubBecause; agent: AgentId; computer: string | null; accounts?: readonly HubAccount[] }

export function hubStandsIn({ because, agent, computer, accounts = [] }: StandIn, hub: string | null): string {
  const has = hub ? 'has' : 'had'
  const lacks = because === 'no_sign_in' ? `None of your computers ${has} a` : `${capital(computer ?? 'the computer')} ${has} no`
  const why = `${lacks} connected ${AGENT_NAME[agent]} account, so ${hub ? `this runs through ${hub}` : 'the hub was used'}.`
  return accounts.some(account => servesClaude(account) && account.kind === 'key') ? `${why} ${hubPrice(accounts, 'it')}` : why
}

type Ended = { reason: string | null | undefined; hub: string | null; agent: AgentId; computer?: string | null | undefined; limit?: PlanLimit | null | undefined; kind?: string | null | undefined }

type Said = { title: string; text: string }

type Facts = { hub: string; Hub: string; program: string; computer: string; again: string; other: string; model: string }

const ENDINGS: Record<string, (facts: Facts) => Said> = {
  hub_off: ({ hub, again }) => ({ title: `Lost contact with ${hub}`, text: `Check that its computer is awake and the hub is on, then ${again}.` }),
  hub_refused: ({ Hub, computer, again }) => ({ title: `${Hub} refused ${computer}`, text: `Open the hub in Router and connect ${computer} again, then ${again}.` }),
  hub_left: ({ hub, computer, again, other }) => ({ title: `${capital(computer)} stopped using ${hub}`, text: `Connect it again in Router, then ${again}. Or ${other}.` }),
  hub_no_account: ({ Hub, program, again, model }) => ({ title: `${Hub} has no account for this work or this model`, text: `On the hub’s computer, turn on or add an account for ${program} that has this model, then ${again}. Or ${model}.` }),
  hub_account_refused: ({ hub, again }) => ({ title: `The provider refused the account on ${hub}`, text: `Check the key on the hub’s computer, then ${again}.` }),
  account_changed: ({ hub, program, computer, again }) => ({ title: `${program} didn’t start with the key of ${hub}`, text: `Legan stopped it, and nothing else was tried. Look for another key or sign-in in the ${program} settings on ${computer} and remove it, then ${again}.` }),
}

const MIDWAY: ReadonlySet<string> = new Set(['hub_off', 'hub_refused', 'plan_limit'])

export function hubEnding(ended: Ended): Said | null {
  const said = endingOf(ended)
  if (!said || ended.kind === 'factory_chat' || !ended.computer || !MIDWAY.has(ended.reason!)) return said
  return { ...said, text: `${said.text} Anything it had written is kept on ${ended.computer}.` }
}

function atLimit(resetsAt: string | undefined, again: string): string {
  if (!resetsAt) return 'Wait until one resets'
  return Date.parse(resetsAt) > Date.now() ? `${capital(again)} then` : `You can ${again} now`
}

function endingOf({ reason, hub, agent, computer, limit, kind }: Ended): Said | null {
  const name = hub ?? 'the hub'
  const build = kind === 'build'
  const again = build ? 'build again' : 'try again'
  const other = build ? 'choose another account on the work order' : 'choose another account in Router and start a new chat'
  if (reason === 'plan_limit') return hub ? { title: `Every account on ${name} is at its limit`, text: `${atLimit(limit?.resetsAt, again)}, or ${other}.` } : null
  if (!reason || !Object.hasOwn(ENDINGS, reason) || (reason === 'account_changed' && !hub)) return null
  const model = build || kind === 'factory_chat' ? other : 'choose another model and send a new message'
  return ENDINGS[reason]!({ hub: name, Hub: capital(name), program: AGENT_NAME[agent], computer: computer ?? 'this computer', again, other, model })
}
