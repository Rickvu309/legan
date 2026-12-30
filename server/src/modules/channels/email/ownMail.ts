import type { AccountId, Queryable } from '../../../platform/index.ts'
import type { ParsedEmail } from './email.ts'

type OwnMail = { item: string | null; heldUntil: Date | null }

async function ownMails(q: Queryable, accountId: AccountId, { inReplyTo, references }: ParsedEmail, inboundId: string | null): Promise<OwnMail[]> {
  const answered = [...inReplyTo, ...references.toReversed()]
  if (!answered.length) return []
  const { rows } = await q.query<OwnMail>(
    `select coalesce(work_item_id, waits_for, continues_item_id) as item, case when status = 'accepted' then claimed_until end as "heldUntil"
     from channels_inbound where account_id = $1 and channel = 'email' and source_id = any($2) and status in ('accepted', 'processed') and kind in ('new', 'reply')
       and ($3::text is null or seq < (select seq from channels_inbound where id = $3))
     order by array_position($2::text[], source_id) limit 40`,
    [accountId, answered, inboundId],
  )
  return rows
}

export const knownIssueOf = async (q: Queryable, accountId: AccountId, parsed: ParsedEmail): Promise<string | null> => (await ownMails(q, accountId, parsed, null))[0]?.item ?? null

export async function issueOfOwnMail(q: Queryable, { id, accountId }: { id: string; accountId: AccountId }, parsed: ParsedEmail, now: Date): Promise<string | null> {
  const first = (await ownMails(q, accountId, parsed, id)).find(({ item, heldUntil }) => item !== null || (heldUntil !== null && heldUntil > now))
  if (first && first.item === null) throw new Error('The mail that this one answers is still being read.')
  return first?.item ?? null
}
