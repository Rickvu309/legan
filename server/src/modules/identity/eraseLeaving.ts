import { retryLocks, type AccountId, type Db, type Queryable, type Tx } from '../../platform/index.ts'
import type { IdentityHandle } from './index.ts'

type Changes = ReturnType<IdentityHandle['memberships']>

async function checkOwner(q: Queryable, person: AccountId) {
  if ((await q.query('select 1 from identity_members where account_id = $1 and person_id <> $1', [person])).rowCount) {
    throw new Error('Other people still belong to this workspace. Remove them before the account is deleted.')
  }
}

async function readers(tx: Tx, workspace: AccountId) {
  const { rows } = await tx.query<{ person: AccountId; role: string; revision: string | null }>(
    `select m.person_id as person, m.role, r.revision from identity_members m
     left join identity_reader_revisions r using (account_id, person_id)
     where m.account_id = $1 order by m.person_id`, [workspace],
  )
  return rows
}

const joined = 'select account_id as workspace from identity_members where person_id = $1 and account_id <> $1 order by account_id'

export function eraseLeaving(db: Db, connected: () => Changes | undefined) {
  return {
    async ready(tx: Tx, person: AccountId) {
      await checkOwner(tx, person)
      return !connected() || !(await tx.query(joined, [person])).rowCount
    },
    async release(person: AccountId, asOf: Date, rehearse: boolean) {
      await db.tx(async tx => {
        await tx.query("select pg_advisory_xact_lock(hashtextextended('identity:erasing:' || $1, 0))", [person])
        await checkOwner(tx, person)
        await tx.query('update identity_accounts set erasing = true where id = $1 and not erasing', [person])
      })
      const changes = connected()
      const counts: Record<string, number> = {}
      if (!changes) return counts
      const { rows } = await db.query<{ workspace: AccountId }>(joined, [person])
      for (const { workspace } of rows) {
        const removed = await retryLocks(3, () => db.tx(async tx => {
          await tx.query("select pg_advisory_xact_lock(hashtextextended('identity:erasing:' || $1, 0))", [person])
          const before = rehearse ? await readers(tx, workspace) : null
          let invitations = 0
          const result = await changes.leave(tx, { workspace, person: workspace }, person, {
            rehearse,
            async removeInvitations() {
              const pending = await tx.query('delete from identity_invitations where account_id = $1 and inviter = $2 and ended_at is null and expires_at > $3', [workspace, person, asOf])
              invitations = pending.rowCount
            },
          })
          if (result.kind === 'refused') {
            if (result.as === 'missing' && !(await tx.query('select 1 from identity_members where account_id = $1 and person_id = $2', [workspace, person])).rowCount) return { invitations, memberships: 0 }
            throw new Error('The person could not leave a workspace. Their account was not deleted, but they may have left other workspaces.')
          }
          if (before) {
            const after = await readers(tx, workspace)
            const others = before.filter(row => row.person !== person)
            if (others.length !== after.length || others.some((row, i) => {
              const next = after[i]
              return !next?.revision || row.person !== next.person || row.role !== next.role || row.revision === next.revision
            })) throw new Error('Leaving changed other memberships or did not update every reader.')
          }
          return { invitations, memberships: 1 }
        }), () => new Error('Memberships are changing. Run the erase again.'))
        if (removed.invitations) counts['identity_invitations'] = (counts['identity_invitations'] ?? 0) + removed.invitations
        if (removed.memberships) counts['identity_members'] = (counts['identity_members'] ?? 0) + removed.memberships
      }
      return counts
    },
  }
}
