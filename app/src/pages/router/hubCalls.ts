import type { HubUsageWeek, TokenWeek } from '../../../../shared/index.ts'
import { api, remote, type ApiError } from '../../lib/remote/index.ts'

const at = (machine: string): string => `/machines/${encodeURIComponent(machine)}/hub`

export const hubCalls = {
  open: async (): Promise<boolean> => !!remote() && (await api().request<{ hubs?: boolean }>('GET', '/machines')).hubs === true,
  use: async (machine: string, hub: string): Promise<string> => (await api().request<{ join: { id: string } }>('PUT', at(machine), { json: { hub } })).join.id,
  usage: async (hub: string, from: string): Promise<HubUsageWeek | null> => remote() ? api().request<HubUsageWeek>('GET', `${at(hub)}/usage?from=${from}`) : null,
  jobs: async (from: string): Promise<TokenWeek | null> => remote() ? api().request<TokenWeek>('GET', `/runs/tokens?${new URLSearchParams({ from, zone: Intl.DateTimeFormat().resolvedOptions().timeZone })}`) : null,
  stop: async (machine: string): Promise<void> => { await api().request('DELETE', at(machine)) },
}

export function failedText(error: unknown, otherwise: string): string {
  const { network, message, status } = error as Partial<ApiError>
  if (network) return 'Legan can’t be reached right now. Check your connection, then try again.'
  return message && status && status < 500 ? message : otherwise
}
