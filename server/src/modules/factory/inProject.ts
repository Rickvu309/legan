import { HttpError, type AccountId, type Tx } from '../../platform/index.ts'
import type { Draft, DraftCollection, FactoryStore } from './store.ts'

export type InProject = <C extends DraftCollection>(tx: Tx, accountId: AccountId, collection: C, project: string, ids: readonly (string | null | undefined)[], what: string) => Promise<Draft<C>[]>

export const createInProject = (store: FactoryStore): InProject => async (tx, accountId, collection, project, ids, what) => {
  const found = []
  for (const id of ids) {
    if (!id) continue
    const record = await store.read(accountId, collection, id, tx)
    if (!record || record.data.project !== project) throw new HttpError(422, 'link_not_found', `${what} is not in this project. Choose another one.`)
    found.push(record)
  }
  return found
}
