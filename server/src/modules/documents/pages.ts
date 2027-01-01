import type { VersionCheck, VersionChecks } from '../../../../shared/index.ts'
import type { AccountId, Platform } from '../../platform/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { MAX_CHECKS } from './checks.ts'
import { ConvertError, countPages, inTurn } from './convert.ts'
import { printed } from './exporting.ts'
import { COUNT_MS } from './limits.ts'
import type { Pictures } from './pictures.ts'
import type { DocState } from './store.ts'
import type { Tool } from './tools.ts'
import type { VersionContent } from './versions.ts'

export type MadeFile = { kind: DocState['kind']; data: DocState['data']; title: string; content: VersionContent }
export type PageCheck = (accountId: AccountId, run: { id: string; until: number }, tool: Tool | null, made: MadeFile | null, checks: VersionChecks) => Promise<VersionChecks>

const tooLong = (pages: number): VersionCheck => ({ says: `The file is ${pages} pages long, not one. Shorten it before you send it, or ask Legan to.`, where: '', source: 'Counted in the PDF that Legan makes', quote: '' })

export function createPageCheck({ clock, log }: Pick<Platform, 'clock' | 'log'>, records: WorkspaceHandle, pictures: Pictures): PageCheck {
  const pagesIn = async (accountId: AccountId, run: { id: string; until: number }, { content, ...made }: MadeFile): Promise<number | null> => {
    if (!('body' in content)) return null
    try {
      return await inTurn(async keepPlace => {
        const { document } = await printed({ workspace: accountId, person: accountId }, records, pictures, { ...made, body: content.body }, { signal: AbortSignal.timeout(COUNT_MS) })
        return countPages({ ...document, at: clock.now().toISOString() }, keepPlace)
      }, { line: 'results', account: accountId, until: run.until })
    } catch (error) {
      log.warn('documents.pages_not_counted', { accountId, runId: run.id, ...(error instanceof ConvertError ? { reason: error.reason } : { error }) })
      return null
    }
  }

  return async (accountId, run, tool, made, checks) => {
    const pages = tool?.onePage && made ? await pagesIn(accountId, run, made) : null
    return pages !== null && pages > 1 ? { ...checks, entries: [tooLong(pages), ...(checks.entries ?? [])].slice(0, MAX_CHECKS) } : checks
  }
}
