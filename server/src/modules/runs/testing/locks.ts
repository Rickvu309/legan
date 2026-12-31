import type { LockKind } from '../../../platform/testing/index.ts'
import { revisionLocks } from '../../identity/testing/locks.ts'
import { computerLocks, hubJoinLocks, hubPlanLocks, hubUseLocks, pairingLocks } from '../../machines/testing/locks.ts'

export const LOCK_ORDER: readonly LockKind[] = [
  { kind: 'factory', sql: /'factory:'/ },
  pairingLocks,
  computerLocks,
  hubPlanLocks,
  hubJoinLocks,
  hubUseLocks,
  { kind: 'places', sql: /'runs:places:'/, each: true },
  { kind: 'conversations', sql: /'runs:' \|\|/, each: true },
  { kind: 'runs', sql: /from runs_runs[^]*for update|update runs_runs/, rows: 'runs_runs' },
  { kind: 'workspace', sql: /'workspace:'/ },
  revisionLocks,
  { kind: 'session', sql: /from runs_sessions[^]*for update|(insert into|update) runs_sessions/ },
]
