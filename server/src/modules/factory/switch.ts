import { HttpError, type AccountId, type Tx } from '../../platform/index.ts'
import type { WorkFailure } from '../../../../shared/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'

type Refusal = { reason: WorkFailure; error: string }

export type SwitchReader = (tx: Tx, accountId: AccountId) => Promise<Refusal | null>

const OFF: Refusal = { reason: 'factory_off', error: 'The software factory is off. Turn it on in Settings, Software factory, then try again.' }

const inside = (value: unknown, key: string): unknown => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined)

export const factoryOn = (settings: unknown): boolean => ['features', 'factory', 'enabled'].reduce(inside, settings) === true

export const createSwitch = (records: WorkspaceHandle): SwitchReader => async (tx, accountId) => {
  const found = await records.get(accountId, 'storeValues', 'settings', { tx })
  return found && !found.deleted && factoryOn(inside(found.data, 'value')) ? null : OFF
}

export async function requireOn(off: SwitchReader, tx: Tx, accountId: AccountId): Promise<void> {
  const refusal = await off(tx, accountId)
  if (refusal) throw new HttpError(403, refusal.reason, refusal.error)
}
