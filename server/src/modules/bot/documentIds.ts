import type { AccountId, Queryable } from '../../platform/index.ts'
import type { DocumentsHandle } from '../documents/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { readableDocuments } from './links.ts'
import { isVietnamese } from './marks.ts'
import { safeTitle } from './words.ts'

const LOOKS_LIKE_ONE = /(?<![\p{L}\p{N}-]|[\p{L}\p{N}-]_+)(?:doc|deck|sample)-[A-Za-z0-9](?:[\w-]*[A-Za-z0-9])?/gu
const MADE_BY_LEGAN = /^(?:doc|deck)-(?:(?=[a-z]*\d)[a-z0-9]{14}|run_[0-9A-Z]{26}(?:-\w+)*)$/
const ADDRESS = /(?<![a-z\d+.-])(?:[a-z][a-z\d+.-]*:\/\/|(?:[a-z\d-]+\.)+[a-z\d-]+(?::\d+)?\/)[^\s<>()[\]]*/giu
const KIND = '(?:id|document|doc|deck|tài liệu|mã)'
const ENDS_IN_KIND = new RegExp(`(?<![\\p{L}\\p{N}])(?:document|doc|deck|tài liệu)[ \\t]*$`, 'iu')
const BETWEEN_PARTS = /[,;|·]|(?<=\s)(?:and|và|&)(?=\s)/u
const CLOSES = '[”"’\'*_`)\\]]*'
const OPENS = '[“"‘\'*_`(\\[]*'
const JOINS = '[\\s:|–—,-]*'
const STILL_COMING = /(?<![ \t])[ \t]*[([][^()[\]\n]{0,300}(?:doc|deck|sample)-[^()[\]\n]{0,300}$|(?<![ \t])[ \t]*`?(?:\/?document\/)?(?<![A-Za-z\d-])(?:doc|deck|sample)-[\w-]*$/u

type Titles = ReadonlyMap<string, string | null>

export type ShowText = (text: string) => string

export type Shown = (accountId: AccountId, said: readonly string[], q?: Queryable) => Promise<ShowText>

const documentIdsIn = (text: string): string[] => [...new Set(text.match(LOOKS_LIKE_ONE) ?? [])]

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const lineAt = (text: string, at: number): string => text.slice(text.lastIndexOf('\n', at - 1) + 1, (text.indexOf('\n', at) + 1 || text.length + 1) - 1)

const has = (line: string, title: string | null | undefined): boolean => !!title && new RegExp(`(?<![\\p{L}\\p{N}])${escaped(title)}(?![\\p{L}\\p{N}])`, 'iu').test(line)

function named(text: string, titles: Titles, start: boolean): string {
  const ids = [...titles.keys()].toSorted((a, b) => b.length - a.length).map(escaped).join('|')
  const one = `\`?(?:/?document/)?(?<![\\p{L}\\p{N}-]|[\\p{L}\\p{N}-]_+)(${ids})(?!_*[\\p{L}\\p{N}]|-[\\p{L}\\p{N}])\`?`
  const alone = new RegExp(`^(?:${KIND}[:\\s]\\s*){0,3}${one}$`, 'iu')
  const kinds = new RegExp(`(?<![\\p{L}\\p{N}])(?:${KIND}[:\\s]\\s*){1,3}(?=${one})`, 'giu')
  const linked = text.replace(new RegExp(`\\[([^\\]\\n]{1,300})\\]\\(\\s*${one}\\s*\\)`, 'gu'), '$1')
  const grouped = linked.replace(/(?:(?<![ \t])|(?<=[)\]][ \t]))([ \t]*)([([])(?=[^()[\]\n]*(?:doc|deck|sample)-)([^()[\]\n]*)([)\]])([ \t]?)/gu, (whole: string, lead: string, open: string, inner: string, close: string, space: string, at: number) => {
    const line = lineAt(linked, at)
    const before = linked.slice(linked.lastIndexOf('\n', at - 1) + 1, at).replace(/^\s*\d+[.)]/, '')
    const parts = inner.split(BETWEEN_PARTS).map(part => part.trim()).map(part => ({ part, id: alone.exec(part)?.[1] }))
    if (!parts.some(({ id }) => id)) return whole
    const isSaid = (id: string) => has(line, titles.get(id))
    if (!/[\p{L}\p{N}]/u.test(before) && parts.every(({ id }) => id)) return parts.some(({ id }) => id && isSaid(id)) ? lead : `${lead}${inner.replace(kinds, '')}${space}`
    const kept = parts.flatMap(({ part, id }) => (!id ? [part] : isSaid(id) ? [] : titles.get(id) ?? []))
    return kept.length ? `${lead}${open}${kept.join(', ')}${close}${space}` : space
  })
  const isVi = isVietnamese(text.replace(LOOKS_LIKE_ONE, ''))
  let out = ''
  let from = 0
  let put = 0
  for (const match of grouped.matchAll(new RegExp(one, 'gu'))) {
    out += grouped.slice(from, match.index)
    const isAfterOne = put > 0 && !/[\p{L}\p{N}]/u.test(out.slice(put))
    from = match.index + match[0].length
    const title = titles.get(match[1] ?? '')
    if (title) {
      const said = isAfterOne ? null : new RegExp(`((?<![\\p{L}\\p{N}])${escaped(title)}${CLOSES})${JOINS}$`, 'iu').exec(out)
      const next = said ? null : new RegExp(`^${JOINS}(?=${OPENS}${escaped(title)}(?![\\p{L}\\p{N}]))`, 'iu').exec(grouped.slice(from, from + title.length + 21))
      if (said) out = out.slice(0, said.index) + (said[1] ?? '')
      else if (next) from += next[0].length
      else {
        out += title
        put = out.length
      }
    } else if (ENDS_IN_KIND.test(out)) out = out.trimEnd()
    else {
      const isStart = /(?:^|[\n.!?]\s)[\s*_>#•-]*$/u.test(out) && (start || out.trim() !== '')
      const words = isVi ? 'một tài liệu' : 'a document'
      out += isStart ? words.charAt(0).toUpperCase() + words.slice(1) : words
    }
  }
  return out + grouped.slice(from)
}

export function withoutDocumentIds(text: string, titles: Titles): string {
  if (!titles.size) return text
  let out = ''
  let from = 0
  for (const { 0: address, index } of text.matchAll(ADDRESS)) {
    out += named(text.slice(from, index), titles, from === 0) + address
    from = index + address.length
  }
  return out + named(text.slice(from), titles, from === 0)
}

export const beforeOpenId = (text: string): string => text.replace(STILL_COMING, '')

export function createShown(db: Queryable, records: Pick<WorkspaceHandle, 'known' | 'list' | 'isOutside' | 'closedIssues' | 'closedDocuments'>, documents: Pick<DocumentsHandle, 'unjudged'>): Shown {
  return async (accountId, said, q = db) => {
    const maybe = [...new Set(said.flatMap(documentIdsIn))]
    if (!maybe.length) return text => text
    const known = await records.known(accountId, maybe, { tx: q })
    const readable = await readableDocuments({ records, documents }, q, accountId, known, { fields: ['title'], tx: q })
    const titles = new Map<string, string | null>([...maybe.filter(id => MADE_BY_LEGAN.test(id)), ...known].map(id => [id, null]))
    for (const { doc } of readable) titles.set(doc.id, safeTitle(doc.title ?? '') || null)
    return text => withoutDocumentIds(text, titles)
  }
}
