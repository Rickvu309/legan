import type { AccountId, RunId, Tx } from '../../platform/index.ts'
import type { RunState } from '../../../../shared/index.ts'
import { allowedOf, type Builder } from './actor.ts'
import type { Factory } from './context.ts'
import { isOnTheMove } from './moving.ts'
import { tellLeft } from './buildEnded.ts'
import { stopBuilds } from './unwanted.ts'

type ChatBuild = { attempt: string; order: string; n: number; askedBy: RunId; state: RunState }
type ChatWait = { order: string; press: string; askedBy: RunId }
export type ChatBuilds = { builds: ChatBuild[]; atWork: number; waiting: ChatWait[] }

const AT_WORK: ReadonlySet<RunState> = new Set(['queued', 'running', 'stopping', 'waiting_input'])
const MAY_WORK: ReadonlySet<RunState> = new Set([...AT_WORK, 'lost'])

export async function buildsOfChat({ records }: Pick<Factory, 'records'>, tx: Tx, accountId: AccountId, chat: string): Promise<ChatBuilds> {
  const asked = new Map((await tx.query<{ id: string; run: RunId }>('select id, asked_run as run from factory_attempts where account_id = $1 and asked_chat = $2', [accountId, chat])).rows.map(row => [row.id, row.run]))
  const attempts = asked.size ? await records.list(accountId, 'workAttempts', { tx, ids: [...asked.keys()], fields: ['order', 'n', 'state', 'startedAt', 'moving'] }) : []
  const builds = attempts.flatMap(({ id, data }) => (data ? [{ ...data, id }] : [])).toSorted((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id))
    .map(({ id, order, n, state, moving }): ChatBuild => ({ attempt: id, order, n, askedBy: asked.get(id)!, state: isOnTheMove({ moving }) ? 'stopping' : state }))
  const { rows: waiting } = await tx.query<ChatWait>(
    `select one->>'order' as "order", id as press, asked_run as "askedBy" from factory_presses, jsonb_array_elements(waiting) as one
     where account_id = $1 and asked_chat = $2 and ended_at is null order by created_at, id`,
    [accountId, chat],
  )
  return { builds, atWork: builds.filter(one => AT_WORK.has(one.state)).length, waiting }
}

export async function stopChatBuilds(factory: Factory, tx: Tx, by: Builder, chat: string): Promise<{ stopped: string[]; removed: string[] }> {
  const { platform, records, store, orders } = factory
  const { workspace: accountId } = by
  const all = await buildsOfChat(factory, tx, accountId, chat)
  const placesOf = async (collection: 'workAttempts' | 'workOrders', ids: string[]) =>
    new Map(by.mayBuild && ids.length ? (await records.list(accountId, collection, { tx, ids, fields: ['project', 'repository'] })).flatMap(({ id, data }) => (data ? [[id, data] as const] : [])) : [])
  const built = await placesOf('workAttempts', all.builds.map(one => one.attempt))
  const waits = await placesOf('workOrders', all.waiting.map(one => one.order))
  const placeIn = (places: typeof built, id: string, order: string) => ({ order, project: places.get(id)?.project ?? '', repository: places.get(id)?.repository })
  const builds = await allowedOf(by, tx, all.builds, ({ attempt, order }) => placeIn(built, attempt, order))
  const waiting = await allowedOf(by, tx, all.waiting, ({ order }) => placeIn(waits, order, order))
  const stopped = await stopBuilds(factory, tx, accountId, builds.filter(one => MAY_WORK.has(one.state)))
  for (const { order, press } of waiting) {
    if ((await store.read(accountId, 'workOrders', order, tx))?.data.line?.press === press) await orders.line(tx, accountId, order, null)
    await tellLeft(platform, tx, accountId, order, press)
  }
  await store.tell(tx, accountId, 'workOrders', stopped.map(one => one.order))
  return { stopped: stopped.map(one => one.attempt), removed: waiting.map(one => one.order) }
}
