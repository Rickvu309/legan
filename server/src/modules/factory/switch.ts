import { HttpError, type AccountId, type Config, type Platform, type Tx } from '../../platform/index.ts'
import type { WorkFailure } from '../../../../shared/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Factory, Lane } from './context.ts'

type Refusal = { reason: WorkFailure; error: string }

export type SwitchReader = (tx: Tx, accountId: AccountId) => Promise<Refusal | null>

const OFF: Refusal = { reason: 'factory_off', error: 'The software factory is off. Turn it on in Settings, Software factory, then try again.' }

export const factoryOff = (): HttpError => new HttpError(403, OFF.reason, OFF.error)

const NOT_OPEN: Refusal = { reason: 'build_not_open', error: 'Building isn’t open for your account yet.' }

const inside = (value: unknown, key: string): unknown => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined)

const SWITCH = ['features', 'factory', 'enabled']

export const factoryOn = (settings: unknown): boolean => SWITCH.reduce(inside, settings) === true

const switchSince = (records: WorkspaceHandle, accountId: AccountId, since: number | null, options?: { tx: Tx }) => records.trueSince(accountId, 'storeValues', 'settings', ['value', ...SWITCH], since, options)

export async function switchedOnAt(records: WorkspaceHandle, accountId: AccountId, options?: { tx: Tx }): Promise<number | null> {
  const found = await switchSince(records, accountId, null, options)
  return found?.now ? found.rev : null
}

const isOn = async (records: WorkspaceHandle, accountId: AccountId, options?: { tx: Tx }): Promise<boolean> => (await switchedOnAt(records, accountId, options)) !== null

export async function onEverSince<T extends number | null>(records: WorkspaceHandle, tx: Tx, accountId: AccountId, revs: readonly T[]): Promise<(since: T) => number | null> {
  const known = revs.flatMap(rev => rev ?? [])
  const found = await switchSince(records, accountId, known.length ? Math.min(...known) : null, { tx })
  return since => (found?.now && since !== null && since >= found.from && since <= found.rev ? found.rev : null)
}

export const createSwitch = (records: WorkspaceHandle): SwitchReader => async (tx, accountId) => ((await isOn(records, accountId, { tx })) ? null : OFF)

type Builders = Pick<Config, 'factoryBuilders'>

export const isBuilder = ({ factoryBuilders: open }: Builders, accountId: AccountId): boolean => open === 'all' || open.has(accountId)

export const buildersOrAll = ({ factoryBuilders: open }: Builders): string[] | null => (open === 'all' ? null : [...open])

export const createBuildGate = ({ config }: Pick<Platform, 'config'>): SwitchReader => async (_tx, accountId) => (isBuilder(config, accountId) ? null : NOT_OPEN)

export type Access = { enabled: boolean; mayBuild: boolean }

export const accessIn = async ({ records, buildGate }: Pick<Factory, 'records' | 'buildGate'>, tx: Tx, accountId: AccountId): Promise<Access> =>
  ({ enabled: await isOn(records, accountId, { tx }), mayBuild: (await buildGate(tx, accountId)) === null })

export function createSwitchState({ platform, requireReader, membershipIn, records, buildGate }: Factory & Pick<IdentityHandle, 'requireReader' | 'membershipIn'>): Lane {
  return {
    routes(app) {
      app.get('/factory', async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const answer = await platform.db.tx(async tx => {
          const membership = await membershipIn(tx, reader)
          if (!membership || membership.role === 'Guest') throw new HttpError(404, 'not_found', 'Nothing is here.')
          const mayUse = membership.factory
          const enabled = await isOn(records, accountId, { tx })
          const mayBuild = mayUse && (await buildGate(tx, accountId)) === null
          return { enabled, mayUse, mayEnable: membership.role === 'Owner', mayBuild, mayTest: mayBuild }
        })
        return c.json(answer, 200, { 'cache-control': 'no-store' })
      })
    },
  }
}

export async function requireOn(off: SwitchReader, tx: Tx, accountId: AccountId): Promise<void> {
  const refusal = await off(tx, accountId)
  if (refusal) throw new HttpError(403, refusal.reason, refusal.error)
}
