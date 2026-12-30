import type { Platform, Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Parts } from './parts.ts'
import { grantOf, lockGrant, readGrant, type Grant, type GrantRow } from './store.ts'

const isOpen = ({ mode, accounts }: Platform['config']['mcp'], workspace: Grant['workspace']): boolean => mode === 'on' || (mode === 'list' && accounts.has(workspace))

const isMember = async (tx: Tx, identity: IdentityHandle, { workspace, person }: Grant): Promise<boolean> => (await identity.membershipIn(tx, { workspace, person })) !== null

export type Check = {
  check(token: string): Promise<Grant | null>
  look(tx: Tx, id: Grant['id']): Promise<Grant | null>
  hold(tx: Tx, id: Grant['id']): Promise<Grant | null>
}

export function createCheck({ platform: { config, db }, identity, store, address }: Pick<Parts, 'platform' | 'identity' | 'store' | 'address'>): Check {
  const standing = async (tx: Tx, grant: Grant) => (isOpen(config.mcp, grant.workspace) && (await isMember(tx, identity, grant)) ? grant : null)
  const open = async (tx: Tx, row: GrantRow | null) => (row && !row.ended_at ? standing(tx, grantOf(row)) : null)
  return {
    async check(token) {
      const grant = address && (await store.byAccess(token, address))
      return grant ? db.tx(tx => standing(tx, grant)) : null
    },
    look: async (tx, id) => open(tx, await readGrant(tx, id)),
    hold: async (tx, id) => open(tx, await lockGrant(tx, id)),
  }
}
