import type { Queryable } from '../../../platform/index.ts'
import type { LockKind } from '../../../platform/testing/index.ts'

export const pairingLocks: LockKind = { kind: 'pairing', sql: /'machines:pair:'/ }
export const codeLocks: LockKind = { kind: 'codes', sql: /update machines_pairing_codes/ }
export const computerLocks: LockKind = { kind: 'computers', sql: /(?<!\bexists\s*\([^()]*)from machines_computers[^]*for (no key |key )?(share|update)|update machines_computers/, rows: 'machines_computers' }
export const pairedAgainReads = /replaced_by[^]*from machines_computers/

const changing = (table: string) => new RegExp(`from ${table}[^]*for (share|update)|(insert into|update|delete from) ${table}`)

export const hubPlanLocks: LockKind = { kind: 'plan', sql: /from machines_hub_plans[^]*for update/ }
export const hubJoinLocks: LockKind = { kind: 'joins', sql: changing('machines_hub_joins') }
export const hubUseLocks: LockKind = { kind: 'uses', sql: changing('machines_hub_uses') }

const ROWS = { computer: 'machines_computers', join: 'machines_hub_joins' }

export const isHeld = async (other: Queryable, what: keyof typeof ROWS, id: string): Promise<boolean> => (await other.query(`select id from ${ROWS[what]} where id = $1 for update skip locked`, [id])).rowCount === 0
