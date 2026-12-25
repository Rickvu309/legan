import { HttpError, type AccountId, type Platform, type Tx } from '../../platform/index.ts'
import type { WorkFailure } from '../../../../shared/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Factory, Lane } from './context.ts'

type Refusal = { reason: WorkFailure; error: string }

export type SwitchReader = (tx: Tx, accountId: AccountId) => Promise<Refusal | null>

const OFF: Refusal = { reason: 'factory_off', error: 'The software factory is off. Turn it on in Settings, Software factory, then try again.' }

const NOT_OPEN: Refusal = { reason: 'build_not_open', error: 'Building isn’t open for your account yet.' }

const inside = (value: unknown, key: string): unknown => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined)

export const factoryOn = (settings: unknown): boolean => ['features', 'factory', 'enabled'].reduce(inside, settings) === true

export async function switchedOnAt(records: WorkspaceHandle, accountId: AccountId, options?: { tx: Tx }): Promise<number | null> {
  const found = await records.get(accountId, 'storeValues', 'settings', options)
  return found && !found.deleted && factoryOn(inside(found.data, 'value')) ? found.rev : null
}

const isOn = async (records: WorkspaceHandle, accountId: AccountId, options?: { tx: Tx }): Promise<boolean> => (await switchedOnAt(records, accountId, options)) !== null

export async function onEverSince(records: WorkspaceHandle, tx: Tx, accountId: AccountId, since: number | null): Promise<number | null> {
  if (since === null) return null
  const now = await switchedOnAt(records, accountId, { tx })
  if (now === null || now === since) return now
  const upTo = (rev: number) => records.past(accountId, 'storeValues', 'settings', ['value'], { tx, upTo: rev })
  const later = (await upTo(now)).slice((await upTo(since)).length)
  return later.length === now - since && later.every(one => factoryOn(one['value'])) ? now : null
}

export const createSwitch = (records: WorkspaceHandle): SwitchReader => async (tx, accountId) => ((await isOn(records, accountId, { tx })) ? null : OFF)

export const createBuildGate = ({ config }: Pick<Platform, 'config'>): SwitchReader => async (_tx, accountId) => (config.factoryBuilders.has(accountId) ? null : NOT_OPEN)

export function createSwitchState({ platform, requireAccount, records, buildGate }: Factory): Lane {
  const mayWork = async (tx: Tx, accountId: AccountId) => {
    const open = (await buildGate(tx, accountId)) === null
    return { mayBuild: open, mayTest: open }
  }
  return {
    routes(app) {
      app.get('/factory', async c => {
        const accountId = await requireAccount(c)
        const answer = await platform.db.tx(async tx => ({ enabled: await isOn(records, accountId, { tx }), mayEnable: true, ...(await mayWork(tx, accountId)) }))
        return c.json(answer, 200, { 'cache-control': 'no-store' })
      })
    },
  }
}

export async function requireOn(off: SwitchReader, tx: Tx, accountId: AccountId): Promise<void> {
  const refusal = await off(tx, accountId)
  if (refusal) throw new HttpError(403, refusal.reason, refusal.error)
}
