import type { OtherComputers } from '../../../../shared/index.ts'
import { api, remote } from '../../lib/remote/index.ts'

export const otherComputerCalls = {
  read: async (id: string): Promise<OtherComputers | null> => remote() ? api().request<OtherComputers>('GET', `/machines/${encodeURIComponent(id)}/others`) : null,
  check: async (id: string, holder: string, way: 'accounts' | 'hub'): Promise<unknown> => api().request('POST', `/machines/${encodeURIComponent(id)}/connections/${encodeURIComponent(holder)}/check`, { json: { way } }),
}
