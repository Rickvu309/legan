import type { AccountId, Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { Store } from './store.ts'
import { NAMES_BEGIN, namesIn, type Allowed } from './tools.ts'

type Deps = { runs: Pick<RunsHandle, 'chats' | 'search'>; store: Pick<Store, 'latest'> }

export async function namedOnly(tx: Tx, { runs, store }: Deps, { workspace, person, session }: { workspace: AccountId; person: AccountId; session: string }): Promise<Allowed | null> {
  if (!(await runs.search.onlyNamed(tx, workspace))) return null
  const names = new Set((await runs.chats.ownWords(tx, workspace, person, { chat: session, having: NAMES_BEGIN })).flatMap(namesIn))
  const named = [...(await runs.search.named(tx, { workspace, person }, [...names])).values()].flatMap(found => (found.length === 1 ? found : []))
  const own = (await store.latest(tx, workspace, session)).map(row => row.session)
  return { names, own: new Set(own), chats: [...new Set([...named, ...own])] }
}
