import type { LockKind } from '../../../platform/testing/index.ts'

export const revisionLocks: LockKind = { kind: 'revisions', sql: /insert into identity_reader_revisions/ }
