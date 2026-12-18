import type { AccountId } from '../../platform/index.ts'
import type { AccountLookup } from './accounts.ts'

export const COMPUTERS_PAGE = '/settings/agents/computer'

export type Links = { page(accountId: AccountId, path: string): Promise<string | null> }

export function createLinks(siteOrigin: string, lookup: Pick<AccountLookup, 'account'>): Links {
  return {
    async page(accountId, path) {
      const slug = (await lookup.account(accountId))?.workspace?.slug
      return slug ? `${siteOrigin}/${slug}${path}` : null
    },
  }
}
