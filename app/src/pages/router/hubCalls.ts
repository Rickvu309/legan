import type { BotNotices, BotNoticesChange, HubAction, HubHolds, HubHours, HubLimit, HubPlan, HubPlanBefore, HubRequest, HubRequests, HubUsageWeek, HubUsedWeek, OnTimes, OtherComputers, StaysOn, TailscaleLink, TailscaleOnComputer, TailscaleSignIn, TailscaleSignInEnd, TokenWeek } from '../../../../shared/index.ts'
import { api, remote, type ApiError } from '../../lib/remote/index.ts'

export type Confirm = { confirmed: true } | { confirmed: false; to: string; sent: boolean; wait: number }

export type Former = { id: string; name: string }
export type HubMessages = { on: boolean; byMail: boolean }

const messagesOf = ({ hubOff, carries }: BotNotices): HubMessages => ({ on: hubOff, byMail: !!carries['email'] })

const one = (machine: string): string => `/machines/${encodeURIComponent(machine)}`
const at = (machine: string): string => `${one(machine)}/hub`
const zone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

export function nothingThere(error: unknown): null {
  if ((error as Partial<ApiError>).status === 404) return null
  throw error
}
const tailscaleAt = (machine: string): string => `${one(machine)}/tailscale`

export type PlanMove = { from?: string; accounts?: Record<string, { to: string; also?: string[]; paid?: true }>; go?: true }

export const hubCalls = {
  countsAfterMs: 6 * 60_000,
  waitsLongMs: 2 * 60_000,
  before: async (hub: string, from?: string): Promise<HubPlanBefore | null> => remote() ? api().request<HubPlanBefore>('GET', `${at(hub)}/plan${from === undefined ? '' : `?${new URLSearchParams({ from })}`}`) : null,
  plan: async (hub: string, computers: readonly string[], leftOut: readonly string[] = [], plan?: string, move: PlanMove = {}): Promise<HubPlan | null> => (await api().request<{ plan: HubPlan | null }>('PUT', '/hub-plan', { json: { hub, computers, ...(leftOut.length && { leftOut }), ...(plan && { plan }), ...move } })).plan,
  planAgain: async (plan: string, machine: string): Promise<void> => { await api().request('POST', `/hub-plan/${encodeURIComponent(plan)}/again`, { json: { machine } }) },
  planNow: async (plan: string): Promise<void> => { await api().request('POST', `/hub-plan/${encodeURIComponent(plan)}/now`) },
  endPlan: async (plan: string): Promise<void> => { await api().request('DELETE', `/hub-plan/${encodeURIComponent(plan)}`) },
  payCosts: async (hub: string, agent: string, yes: { to: string; also?: string[]; paid: true }): Promise<void> => { await api().request('PUT', `${at(hub)}/costs`, { json: { agent, ...yes } }) },
  open: async (): Promise<boolean> => !!remote() && (await api().request<{ hubs?: boolean }>('GET', '/machines')).hubs === true,
  staysOn: async (machine: string): Promise<StaysOn | null> => remote() ? api().request<StaysOn>('GET', `${one(machine)}/stays-on`).catch(nothingThere) : null,
  asking: async (machine: string): Promise<HubRequests | null> => remote() ? api().request<HubRequests>('GET', `${at(machine)}/requests`).catch(nothingThere) : null,
  ask: async (machine: string, action: HubAction): Promise<HubRequest> => (await api().request<{ request: HubRequest }>('POST', `${at(machine)}/requests`, { json: { action } })).request,
  accounts: async (hub: string): Promise<HubHolds | null> => remote() ? api().request<HubHolds>('GET', `${at(hub)}/accounts`).catch(nothingThere) : null,
  onTimes: async (machine: string): Promise<OnTimes | null> => remote() ? api().request<OnTimes>('GET', `${one(machine)}/on-times`).catch(nothingThere) : null,
  hours: async (hub: string): Promise<HubHours | null> => remote() ? api().request<HubHours>('GET', `${at(hub)}/hours?${new URLSearchParams({ zone: zone() })}`).catch(nothingThere) : null,
  signInEnd: async (machine: string): Promise<TailscaleSignInEnd | null> => remote() ? (await api().request<OtherComputers>('GET', `${one(machine)}/others`)).signIn ?? null : null,
  tailscale: async (machine: string, hub?: string, signal?: AbortSignal): Promise<TailscaleOnComputer | null> => remote() ? api().request<TailscaleOnComputer>('GET', `${tailscaleAt(machine)}${hub === undefined ? '' : `?${new URLSearchParams({ hub })}`}`, { signal }) : null,
  signIn: async (machine: string): Promise<TailscaleSignIn> => (await api().request<{ signIn: TailscaleSignIn }>('POST', `${tailscaleAt(machine)}/sign-in`)).signIn,
  link: async (machine: string): Promise<TailscaleLink> => api().request<TailscaleLink>('POST', `${tailscaleAt(machine)}/link`),
  confirm: async (): Promise<Confirm> => api().request<Confirm>('POST', '/auth/confirm', { json: {} }),
  confirmCode: async (code: string): Promise<void> => { await api().request('POST', '/auth/confirm/verify', { json: { code } }) },
  use: async (machine: string, hub: string): Promise<string> => (await api().request<{ join: { id: string } }>('PUT', at(machine), { json: { hub } })).join.id,
  usage: async (hub: string, from: string): Promise<HubUsageWeek | null> => remote() ? api().request<HubUsageWeek>('GET', `${at(hub)}/usage?from=${from}`) : null,
  used: async (machine: string, from: string): Promise<HubUsedWeek | null> => remote() ? api().request<HubUsedWeek>('GET', `${at(machine)}/used?from=${from}`) : null,
  remove: async (hub: string, guest: string): Promise<void> => { await api().request('DELETE', `${at(hub)}/guests/${encodeURIComponent(guest)}`) },
  former: async (hub: string): Promise<Former[]> => remote() ? (await api().request<{ guests: Former[] }>('GET', `${at(hub)}/former`)).guests : [],
  unname: async (hub: string, guest: string): Promise<void> => { await api().request('DELETE', `${at(hub)}/former/${encodeURIComponent(guest)}/name`) },
  jobs: async (from: string): Promise<TokenWeek | null> => remote() ? api().request<TokenWeek>('GET', `/runs/tokens?${new URLSearchParams({ from, zone: zone() })}`) : null,
  limit: async (hub: string, guest: string, limit: HubLimit | null): Promise<void> => { await api().request('PUT', `${at(hub)}/guests/${encodeURIComponent(guest)}/limit`, { json: { limit } }) },
  messages: async (): Promise<HubMessages | null> => remote() ? messagesOf(await api().request<BotNotices>('GET', '/bot/notices')) : null,
  setMessages: async (hubOff: boolean): Promise<HubMessages> => messagesOf(await api().request<BotNotices>('PATCH', '/bot/notices', { json: { hubOff } satisfies BotNoticesChange })),
  stop: async (machine: string): Promise<void> => { await api().request('DELETE', at(machine)) },
}

export function failedText(error: unknown, otherwise: string): string {
  const { network, message, status, wordless } = error as Partial<ApiError>
  if (network) return 'Legan can’t be reached right now. Check your connection, then try again.'
  return message && !wordless && status && status < 500 ? message : otherwise
}
