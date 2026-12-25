import type { OtherComputers } from '../../../../shared/index.ts'
import { api, remote } from '../../lib/remote/index.ts'

export const otherComputerCalls = {
  read: async (id: string): Promise<OtherComputers | null> => remote() ? api().request<OtherComputers>('GET', `/machines/${encodeURIComponent(id)}/others`) : null,
}
