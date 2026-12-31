import type { Tx } from '../../../platform/index.ts'
import type { Caller } from '../actor.ts'
import type { Factory } from '../context.ts'
import { accessIn, type Access } from '../switch.ts'

export type ReadActions = Readonly<{
  access(tx: Tx, caller: Caller): Promise<Access>
}>

export const createReadActions = (factory: Factory): ReadActions => ({
  access: (tx, { workspace }) => accessIn(factory, tx, workspace),
})
