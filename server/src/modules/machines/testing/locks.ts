import type { LockKind } from '../../../platform/testing/index.ts'

export const computerLocks: LockKind = { kind: 'computers', sql: /from machines_computers[^]*for (share|update)|update machines_computers/ }

const changing = (table: string) => new RegExp(`from ${table}[^]*for (share|update)|(insert into|update|delete from) ${table}`)

export const hubJoinLocks: LockKind = { kind: 'joins', sql: changing('machines_hub_joins') }
export const hubUseLocks: LockKind = { kind: 'uses', sql: changing('machines_hub_uses') }
