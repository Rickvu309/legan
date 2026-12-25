import type { AddressState, AddressStates } from '../../../../shared/index.ts'
import { api, remote } from '../../lib/remote/index.ts'

const at = (machine: string) => `/machines/${encodeURIComponent(machine)}`

export const addressCalls = {
  read: async (machine: string): Promise<AddressState[]> => remote() ? (await api().request<AddressStates>('GET', `${at(machine)}/addresses`)).addresses : [],
  check: async (machine: string, source: string): Promise<unknown> => api().request('POST', `${at(machine)}/sources/${encodeURIComponent(source)}/check`),
}
