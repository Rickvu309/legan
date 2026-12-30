import type { Tx } from '../../../platform/index.ts'
import type { Caller } from '../actor.ts'
import type { FactoryStore } from '../store.ts'

type Read<Asked extends unknown[], Told> = (tx: Tx, caller: Caller, ...asked: Asked) => Promise<Told>

export function guarded<R extends Readonly<Record<string, Read<never[], unknown>>>>({ letIn }: Pick<FactoryStore, 'letIn'>, reads: R): R {
  const behind = <Asked extends unknown[], Told>(read: Read<Asked, Told>): Read<Asked, Told> => async (tx, caller, ...asked) => {
    if ('agent' in caller) await letIn(tx, caller)
    return read(tx, caller, ...asked)
  }
  return Object.fromEntries(Object.entries(reads).map(([name, read]) => [name, behind(read)])) as R
}
