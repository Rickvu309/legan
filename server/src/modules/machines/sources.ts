import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { AgentId, DetectedAccount, WorkFailure } from '../../../../shared/index.ts'
import type { AccountId, Queryable } from '../../platform/index.ts'

const WITH_A_TOKEN = new Set(['oauth_token', 'api_key', 'api_key_helper'])

export const CUSTOM_ADDRESS = 'Custom address'

export const markSchema: z.ZodType<string | null> = z.string().regex(/^[0-9a-f]{64}$/).nullish().catch(null).transform(value => value ?? null)
export const addressSchema: z.ZodType<DetectedAccount['address']> = z.object({ host: z.string().regex(/^[\p{L}\p{N}._\-:[\]]{1,260}$/u), custom: z.boolean() }).nullish().catch(null)

export function sharedBy<A extends Pick<DetectedAccount, 'method' | 'fingerprint' | 'mark' | 'address'>>(account: A): A {
  const custom = account.address?.custom === true && WITH_A_TOKEN.has(account.method)
  return {
    ...account,
    mark: account.fingerprint || custom ? account.mark ?? null : null,
    ...(account.address && { address: { ...account.address, custom } }),
  }
}

type SignInRow = { id: string; version: number; agent: string; mark: string | null | undefined }

export const sourceKey = ({ id, version, agent, mark }: SignInRow): string => (mark ? `${agent}/mark/${mark}` : `${id}/${version}`)

export type SignInFacts = { id: string; version: number; machine: string; agent: AgentId; mark: string | null | undefined; label: string; refusal: WorkFailure | null }

export async function accountsKey(q: Queryable, accountId: AccountId): Promise<string> {
  const { rows } = await q.query<{ accounts_key: string }>(
    `insert into machines_workspaces (account_id, accounts_key) values ($1, $2)
     on conflict (account_id) do update set accounts_key = machines_workspaces.accounts_key returning accounts_key`,
    [accountId, randomBytes(32).toString('hex')],
  )
  const key = rows[0]?.accounts_key
  if (!key) throw new Error('The key of a workspace was not written.')
  return key
}
