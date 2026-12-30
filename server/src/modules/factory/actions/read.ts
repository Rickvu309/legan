import type { AccountId, Tx } from '../../../platform/index.ts'
import type { Factory } from '../context.ts'
import { isOn } from '../switch.ts'

export type ReadActions = {
  access(tx: Tx, accountId: AccountId): Promise<{ enabled: boolean; mayBuild: boolean }>
}

export const createReadActions = ({ records, buildGate }: Factory): ReadActions => ({
  access: async (tx, accountId) => ({ enabled: await isOn(records, accountId, { tx }), mayBuild: (await buildGate(tx, accountId)) === null }),
})
