import type { Block, Doc, DocumentVersion } from '../../../../../shared/index.ts'
import { same } from '../../../lib/remote/index.ts'
import { besideOthers } from '../../../lib/rights/rights.ts'
import type { AnySlide } from './anySlide.ts'
import { isAutosave, localVersions } from './historyRows.ts'

type Applied = { applied?: boolean | null; reason?: string | null; kept?: boolean | null | undefined; n: number }

type Newest = { n: number; content: unknown } | null | undefined

type Header = { n: number | null; edited: boolean | null; kept?: boolean }

type SaveStatus = { text?: string; save?: boolean } | null

type Saved = { status?: string; rev?: number; version?: { n: number } }

type NumberedSave = Saved & Required<Pick<Saved, 'version'>>

export const numberedSave = (result: Saved | null | undefined): result is NumberedSave =>
  !!result?.version && Number.isInteger(result.version.n) && result.version.n > 0

type Refusal = { code?: string; message?: string; wordless?: boolean } | null | undefined

export const versionsFor = (records: DocumentVersion[] | null | undefined, documentId: string | null | undefined): DocumentVersion[] =>
  (Array.isArray(records) ? records : []).filter(v => v && v.document === documentId && Number.isInteger(v.n)).toSorted((a, b) => b.n - a.n)

export const newestApplied = <V extends { applied?: boolean | null }>(versions: readonly V[]): V | null => versions.find(v => v.applied) ?? null

export const versionKey = (documentId: string | null | undefined, v: Pick<DocumentVersion, 'n' | 'at' | 'rev'>): string => `${documentId}:${v.n}:${v.at}:${v.rev}`

export const authorOf = (v: Pick<DocumentVersion, 'by'>, me: string, shared = besideOthers()): string | null => (!v.by || v.by === 'legan' || shared ? v.by || null : me)

export const contentOf = (kind: string | null | undefined, version: { slides?: AnySlide[]; body?: Block[] } | null | undefined): AnySlide[] | Block[] => (kind === 'deck' ? version?.slides ?? [] : version?.body ?? [])

export const newestChosen = <V extends Applied>(versions: readonly V[]): V | null => versions.find(v => v.applied && !isAutosave(v)) ?? null

export function headerState(versions: readonly Applied[], newest: Newest, current: unknown): Header | null {
  const shown = newestApplied(versions)
  if (!shown) return null
  const loaded = newest?.n === shown.n
  if (isAutosave(shown)) return { n: newestChosen(versions)?.n ?? null, edited: !loaded || !same(current, newest.content), kept: false }
  if (!loaded) return { n: shown.n, edited: null }
  return { n: shown.n, edited: !same(current, newest.content) }
}

export function saveStatus(header: Header | null | undefined, readOnly: boolean | undefined): SaveStatus {
  if (header?.edited === null) return null
  if (!header) return readOnly ? null : { save: true }
  if (readOnly && header.kept === false) return header.n ? { text: `Edited since version ${header.n}` } : null
  if (header.edited) return readOnly ? { text: `Edited since version ${header.n}` } : { save: true }
  if (header.kept === false) return { text: 'Saved', save: true }
  return { text: `Version ${header.n} saved` }
}

export function savedText(result: NumberedSave, noun: string): string {
  const n = result.version.n
  if (result.status === 'conflict') return `This ${noun} changed while you saved. Your copy is kept as version ${n}, not applied.`
  return `Saved version ${n}`
}

const firstOf = (problems: string): string => {
  const first = problems.split('; ')[0]!.replace(/\.$/, '')
  return first.charAt(0).toUpperCase() + first.slice(1)
}

export function refusalText(error: unknown, action: string): string {
  const refusal = error as Refusal
  if (refusal?.code === 'network') return `Legan can’t be reached right now. Check your connection, then try to ${action} again.`
  if (refusal?.code === 'document_changed') return action === 'restore'
    ? 'The document changed just now. Review the version before restoring again.'
    : `The document changed just now. Try to ${action} again.`
  if (refusal?.code === 'not_found') return `Legan couldn’t find this. It may be deleted. ${action === 'save' ? 'Copy your text before you leave this page.' : 'Reload the page to see what is there now.'}`
  if (refusal?.code === 'invalid_content' && refusal.message) return `Part of this can’t be saved. ${firstOf(refusal.message)}. Change it, then try again.`
  if (refusal?.message && !refusal.wordless) return refusal.message
  return `Could not ${action}. Try again.`
}

const blocksKey = (blocks: readonly Block[] | undefined): string => JSON.stringify((blocks ?? []).map(({ id, ...rest }) => rest))

export function localDocumentHeader(doc: Pick<Doc, 'revisions' | 'body'>): Header | null {
  const revisions = (doc.revisions ?? []).filter(r => r.applied !== false)
  const versions = localVersions(revisions)
  if (!isAutosave(versions[0])) return { n: revisions[0]?.n || 1, edited: blocksKey(revisions[0]?.body) !== blocksKey(doc.body) }
  return headerState(versions, { n: revisions[0]!.n, content: revisions[0]!.body }, doc.body)
}

const NOT_SAVED = 'The current text couldn’t be saved, so nothing was replaced.'

export async function adoptKept({ edited, save, restore }: { edited: boolean | null | undefined; save: () => Promise<Saved | null | undefined>; restore: () => Promise<unknown> }): Promise<void> {
  let saved: Saved | null | undefined = null
  if (edited) {
    try {
      saved = await save()
    } catch (error) {
      throw new Error(`${NOT_SAVED} ${refusalText(error, 'save')}`, { cause: error })
    }
    if (!numberedSave(saved)) throw new Error(`${NOT_SAVED} Try again.`)
    if (saved.status === 'conflict') throw new Error(`The document changed while the current text was being saved, so nothing was replaced. Your text is kept as version ${saved.version.n}.`)
  }
  try {
    await restore()
  } catch (error) {
    const kept = numberedSave(saved) ? `The current text is saved as version ${saved.version.n}. ` : ''
    throw new Error(kept + refusalText(error, 'use Legan’s version'), { cause: error })
  }
}
