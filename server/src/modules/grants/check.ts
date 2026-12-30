import type { Platform, Tx } from '../../platform/index.ts'
import type { Parts } from './parts.ts'
import { grantOf, lockGrant, type Grant } from './store.ts'

export const isOpen = ({ mode, accounts }: Platform['config']['mcp'], workspace: Grant['workspace']): boolean => mode === 'on' || (mode === 'list' && accounts.has(workspace))

export type Check = {
  check(token: string): Promise<Grant | null>
  hold(tx: Tx, id: Grant['id']): Promise<Grant | null>
}

export function createCheck({ platform: { config, db }, identity, store, address }: Pick<Parts, 'platform' | 'identity' | 'store' | 'address'>): Check {
  const standing = async (tx: Tx, grant: Grant) => (isOpen(config.mcp, grant.workspace) && (await identity.isReaderIn(tx, grant)) ? grant : null)
  return {
    async check(token) {
      const grant = address && (await store.byAccess(token, address))
      return grant ? db.tx(tx => standing(tx, grant)) : null
    },
    async hold(tx, id) {
      const row = await lockGrant(tx, id)
      return row && !row.ended_at ? standing(tx, grantOf(row)) : null
    },
  }
}
