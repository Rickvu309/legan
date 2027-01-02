import type { AccountId, RunId, Tx } from '../../platform/index.ts'
import type { LineReason, RunState } from '../../../../shared/index.ts'
import { allowedOf, type Builder } from './actor.ts'
import type { Factory } from './context.ts'
import { failedMoveOf, isOnTheMove, type FailedMove } from './moving.ts'
import { leftBy } from './lineLeft.ts'
import { tellLeft } from './buildEnded.ts'
import { stopBuilds } from './unwanted.ts'

type Named = { order: string; project: string; key: string; title: string; press: string | null; askedBy: RunId }
type ChatBuild = Named & { attempt: string; n: number; run: RunId; session: string; state: RunState; computer: string; movesTo: string | null; failedMove: FailedMove | null }
type ChatWait = Named & { press: string; why: LineReason | null; leftBy: AccountId | null }
export type ChatBuilds = { builds: ChatBuild[]; atWork: number; waiting: ChatWait[]; left: ChatWait[] }
export type Only = { runs?: readonly RunId[]; orders?: readonly string[] }

const AT_WORK: ReadonlySet<RunState> = new Set(['queued', 'running', 'stopping', 'waiting_input'])
const MAY_WORK: ReadonlySet<RunState> = new Set([...AT_WORK, 'lost'])

export async function buildsOfChat({ records }: Pick<Factory, 'records'>, tx: Tx, accountId: AccountId, chat: string): Promise<ChatBuilds> {
  const asked = new Map((await tx.query<{ id: string; run: RunId; press: string | null }>('select id, asked_run as run, press from factory_attempts where account_id = $1 and asked_chat = $2', [accountId, chat])).rows.map(row => [row.id, row]))
  const { rows: pressed } = await tx.query<{ order: string; press: string; askedBy: RunId; waits: boolean }>(
    `select one as "order", p.id as press, asked_run as "askedBy", ended_at is null and waiting @> jsonb_build_array(jsonb_build_object('order', one)) as waits
     from factory_presses p, jsonb_array_elements_text(orders) as one
     where account_id = $1 and asked_chat = $2 and (ended_at is null or not exists (select 1 from factory_attempts a where a.account_id = $1 and a.press = p.id and split_part(a.id, ':', 1) = one)) order by created_at, id`,
    [accountId, chat],
  )
  const attempts = asked.size ? await records.list(accountId, 'workAttempts', { tx, ids: [...asked.keys()], fields: ['order', 'n', 'state', 'startedAt', 'run', 'session', 'target', 'moving', 'unfinished'] }) : []
  const found = attempts.flatMap(({ id, data }) => (data ? [{ ...data, id }] : []))
  const ids = [...new Set([...found, ...pressed].map(({ order }) => order))]
  const orders = new Map((ids.length ? await records.list(accountId, 'workOrders', { tx, ids, fields: ['project', 'key', 'title', 'line', 'lineEnded'] }) : []).flatMap(({ id, data }) => (data ? [[id, data] as const] : [])))
  const named = (order: string) => ({ order, project: orders.get(order)?.project ?? '', key: orders.get(order)?.key ?? '', title: orders.get(order)?.title ?? '' })
  const builds = found.toSorted((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id))
    .map(({ id, order, n, state, run, session, target, moving, unfinished }): ChatBuild => ({ ...named(order), attempt: id, n, askedBy: asked.get(id)!.run, press: asked.get(id)!.press, run: run as RunId, session, state: isOnTheMove({ moving }) ? 'stopping' : state, computer: target.machineName, movesTo: isOnTheMove({ moving }) ? moving!.computer : null, failedMove: failedMoveOf({ state, moving, unfinished }) }))
  const built = new Set(builds.map(({ press, order }) => `${press}:${order}`))
  const by = await leftBy(tx, accountId, pressed.flatMap(one => (one.waits ? [] : [one.press])))
  const inLine = pressed.filter(({ press, order }) => !built.has(`${press}:${order}`)).map(({ waits, ...one }) => {
    const { line, lineEnded } = orders.get(one.order) ?? {}
    return { waits, one: { ...named(one.order), press: one.press, askedBy: one.askedBy, why: line?.press === one.press ? line.why : (!waits && !line && lineEnded) || null, leftBy: waits ? null : by(one.press, one.order) } }
  })
  const those = (which: boolean): ChatWait[] => inLine.flatMap(({ waits, one }) => (waits === which ? [one] : []))
  return { builds, atWork: builds.filter(one => AT_WORK.has(one.state)).length, waiting: those(true), left: those(false) }
}

export async function stopChatBuilds(factory: Factory, tx: Tx, by: Builder, chat: string, { runs, orders: only }: Only = {}): Promise<{ stopped: string[]; removed: string[] }> {
  const { platform, records, store, orders } = factory
  const { workspace: accountId } = by
  const found = await buildsOfChat(factory, tx, accountId, chat)
  const isMeant = ({ askedBy, order }: Named) => (!runs || runs.includes(askedBy)) && (!only || only.includes(order))
  const all = { builds: found.builds.filter(isMeant), waiting: found.waiting.filter(isMeant) }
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
