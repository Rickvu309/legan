import type { AccountId, Queryable } from '../../../platform/index.ts'

export function membersFor(db: Queryable, workspace: AccountId): { leave(person: AccountId): Promise<unknown> } {
  return {
    leave: person => db.query('delete from identity_members where account_id = $1 and person_id = $2', [workspace, person]),
  }
}
