import type { AccountId, Queryable } from '../../platform/index.ts'
import type { DocumentsHandle } from '../documents/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { readableDocuments } from './links.ts'
import { isVietnamese } from './marks.ts'
import { resting } from './resting.ts'
import { safeTitle, TITLE_CHARS } from './words.ts'

const START = '(?=(?:doc|deck|sample)-)(?<![\\p{L}\\p{N}-]|[\\p{L}\\p{N}-]_+)(?:doc|deck|sample)-[A-Za-z0-9]'
const LOOKS_LIKE_ONE = new RegExp(`${START}(?:[\\w-]*[A-Za-z0-9])?`, 'gu')
const MADE_BY_LEGAN = /^(?:doc|deck)-(?:(?=[a-z]*\d)[a-z0-9]{14}|run_[0-9A-Z]{26}(?:-\w+)*)$/
const ADDRESS = /(?<![a-z\d+.-])(?:[a-z][a-z\d+.-]*:\/\/|(?:[a-z\d-]+\.)+[a-z\d-]+(?::\d+)?\/)[^\s<>()[\]]*/giu
const NAMES_ONE = /(?:doc|deck|sample)-/
const PATH = '`?(?:/?document/)?'
const WRITTEN = new RegExp(`(${PATH})(${START}[\\w-]*)`, 'gu')
const WHOLE = new RegExp(`^${PATH}(${START}(?:[\\w-]*[A-Za-z0-9])?)\`?$`, 'u')
const LINKED = new RegExp(`\\]\\(\\s*${PATH}(${START}(?:[\\w-]*[A-Za-z0-9])?)\`?\\s*\\)`, 'gu')
const ID_ENDS = /[A-Za-z0-9](?!_*[\p{L}\p{N}]|-[\p{L}\p{N}])/gu
const KIND = '(?:(?:id|document|doc|deck|tài liệu|mã)[:\\s]\\s*)'
const KINDS_FIRST = new RegExp(`^${KIND}{1,3}`, 'iu')
const KINDS = new RegExp(`(?<![\\p{L}\\p{N}])${KIND}{1,3}(?=${PATH}(?:doc|deck|sample)-)`, 'giu')
const ENDS_IN_KIND = /(?<![\p{L}\p{N}])(?:document|doc|deck|tài liệu)[ \t]*$/iu
const GROUP = /(?:(?<![ \t])|(?<=[)\]][ \t]))([ \t]*)([([])(?=[^()[\]\n]*(?:doc|deck|sample)-)([^()[\]\n]*)([)\]])([ \t]?)/gu
const BETWEEN_PARTS = /[,;|·]|(?<=\s)(?:and|và|&)(?=\s)/u
const CLOSES = '[”"’\'*_`)\\]]*'
const OPENS = '[“"‘\'*_`(\\[]*'
const JOINS = '[\\s:|–—,-]*'
const LETTER = /[\p{L}\p{N}]/u
const LETTER_BEFORE = /[\p{L}\p{N}]$/u
const LETTER_AFTER = /^[\p{L}\p{N}]/u
const OPEN_GROUP = /^[^\n]{0,300}(?:doc|deck|sample)-[^\n]{0,300}$/
const beginningsOf = (word: string): string[] => Array.from(word, (_, at) => word.slice(0, at + 1))
const MAY_BECOME_ID = new RegExp(`^\\s*(?:${KIND}){0,3}${PATH}(?:${['doc-', 'deck-', 'sample-', '/document/', 'document/', 'tài liệu', 'mã', 'id'].flatMap(beginningsOf).join('|')})?$`, 'iu')
const OPEN_ID = /(?<![A-Za-z\d-])(?:doc|deck|sample)-/

export const MOST_IDS = 100
export const MOST_PLACES = 1000
const ID_CHARS = 128
const LANGUAGE_CHARS = 20_000
const LABEL_CHARS = 300
const GROUP_CHARS = 607
const LOOK_BACK = TITLE_CHARS + 40
const TRIES = 50

type Titles = ReadonlyMap<string, string | null>

type Named = { title: string; said: RegExp; next: RegExp; inBrackets: RegExp }

export type ShowText = (text: string) => string

export type Wording = { show: ShowText; titled: string[] }

export type WordingOf = (accountId: AccountId, said: readonly string[], q?: Queryable) => Promise<Wording>

export type Shown = (accountId: AccountId, said: readonly string[], q?: Queryable) => Promise<ShowText>

function idsIn(text: string): { ids: Set<string>; end: number } {
  const ids = new Set<string>()
  let places = 0
  for (const { 0: id, index } of text.matchAll(LOOKS_LIKE_ONE)) {
    if (++places > MOST_PLACES) return { ids, end: index }
    if (id.length <= ID_CHARS && ids.size < MOST_IDS) ids.add(id)
  }
  return { ids, end: text.length }
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function has(line: string, title: string): boolean {
  const wanted = title.toLowerCase()
  for (let at = line.indexOf(wanted), tries = 0; at >= 0 && tries < TRIES; at = line.indexOf(wanted, at + 1), tries++) {
    const end = at + wanted.length
    if (!LETTER_BEFORE.test(line.slice(Math.max(0, at - 2), at)) && !LETTER_AFTER.test(line.slice(end, end + 2))) return true
  }
  return false
}

function lines(text: string) {
  let end = -1
  let words = 0
  let line = ''
  const said = new Map<string, boolean>()
  return (at: number) => {
    if (at > end || end < 0) {
      const start = text.lastIndexOf('\n', at - 1) + 1
      const next = text.indexOf('\n', at)
      end = next < 0 ? text.length : next
      const own = text.slice(start, end)
      const number = /^\s*\d+[.)]/.exec(own)?.[0].length ?? 0
      const first = own.slice(number).search(LETTER)
      words = first < 0 ? end : start + number + first
      line = own.toLowerCase()
      said.clear()
    }
    return {
      isFirst: words >= at,
      says(title: string): boolean {
        const known = said.get(title) ?? has(line, title)
        said.set(title, known)
        return known
      },
    }
  }
}

function written() {
  let whole = ''
  let end = ''
  let hasWords = false
  let isAfterTitle = false
  return {
    end: () => end,
    isAfterTitle: () => isAfterTitle,
    isStart: (start: boolean) => (whole ? /[\n.!?]\s[\s*_>#•-]*$/u : /(?:^|[\n.!?]\s)[\s*_>#•-]*$/u).test(end) && (start || hasWords || end.trim() !== ''),
    add(text: string, isTitle = false) {
      isAfterTitle = isTitle || (isAfterTitle && !LETTER.test(text))
      end += text
      if (end.length <= 4 * LOOK_BACK) return
      const done = end.slice(0, -LOOK_BACK)
      hasWords ||= done.trim() !== ''
      whole += done
      end = end.slice(-LOOK_BACK)
    },
    cut(length: number) {
      end = end.slice(0, length)
    },
    all: () => whole + end,
  }
}

function withoutLinks(text: string, isKnown: (id: string) => boolean): string {
  let out = ''
  let from = 0
  for (const { 0: { length }, 1: id = '', index } of text.matchAll(LINKED)) {
    if (!isKnown(id)) continue
    const least = Math.max(from, index - LABEL_CHARS - 1)
    const near = text.slice(least, index)
    const open = near.indexOf('[', Math.max(near.lastIndexOf(']'), near.lastIndexOf('\n')) + 1)
    if (open < 0 || open === near.length - 1) continue
    out += text.slice(from, least + open) + near.slice(open + 1)
    from = index + length
  }
  return out + text.slice(from)
}

function knownIn(run: string, after: string, isKnown: (id: string) => boolean): string | undefined {
  const ends: number[] = []
  for (const { index } of (run + after).matchAll(ID_ENDS)) {
    if (index >= Math.min(run.length, ID_CHARS)) break
    ends.push(index + 1)
  }
  return ends.toReversed().map(end => run.slice(0, end)).find(isKnown)
}

function named(text: string, isKnown: (id: string) => boolean, namedAs: (id: string) => Named | null, start: boolean): string {
  if (!NAMES_ONE.test(text)) return text
  const linked = withoutLinks(text, isKnown)
  const lineAt = lines(linked)
  const titleOf = (id: string) => namedAs(id)?.title
  const idOf = (part: string) => {
    const id = WHOLE.exec(part.replace(KINDS_FIRST, ''))?.[1]
    return id && isKnown(id) ? id : undefined
  }
  const grouped = linked.replace(GROUP, (whole: string, lead: string, open: string, inner: string, close: string, space: string, at: number) => {
    const parts = inner.split(BETWEEN_PARTS).map(part => part.trim()).map(part => ({ part, id: idOf(part) }))
    if (!parts.some(({ id }) => id)) return whole
    const line = lineAt(at)
    const isSaid = (id: string) => {
      const title = titleOf(id)
      return !!title && line.says(title)
    }
    if (line.isFirst && parts.every(({ id }) => id)) return parts.some(({ id }) => id && isSaid(id)) ? lead : `${lead}${inner.replace(KINDS, '')}${space}`
    const kept = parts.flatMap(({ part, id }) => (!id ? [part] : isSaid(id) ? [] : titleOf(id) ?? []))
    return kept.length ? `${lead}${open}${kept.join(', ')}${close}${space}` : space
  })
  let unnamed: string | undefined
  const out = written()
  let from = 0
  const ids = new RegExp(WRITTEN)
  for (let match = ids.exec(grouped); match; match = ids.exec(grouped)) {
    const [, path = '', run = ''] = match
    const starts = match.index + path.length
    const id = knownIn(run, grouped.slice(starts + run.length, starts + run.length + 2), isKnown)
    if (!id) {
      ids.lastIndex = starts + 1
      continue
    }
    out.add(grouped.slice(from, match.index))
    from = starts + id.length
    if (grouped[from] === '`') from++
    const known = namedAs(id)
    if (known) {
      const said = out.isAfterTitle() ? null : known.said.exec(out.end())
      const after = said ? '' : grouped.slice(from, from + known.title.length + 21)
      const inBrackets = known.inBrackets.exec(after)
      const next = inBrackets ? null : known.next.exec(after)
      if (said) out.cut(said.index + (said[1] ?? '').length)
      else if (next) from += next[0].length
      else {
        out.add(known.title, true)
        from += inBrackets?.[0].length ?? 0
      }
    } else if (ENDS_IN_KIND.test(out.end())) out.cut(out.end().trimEnd().length)
    else {
      unnamed ??= isVietnamese(text.slice(0, LANGUAGE_CHARS).replace(LOOKS_LIKE_ONE, '')) ? 'một tài liệu' : 'a document'
      out.add(out.isStart(start) ? unnamed.charAt(0).toUpperCase() + unnamed.slice(1) : unnamed)
    }
    ids.lastIndex = from
  }
  out.add(grouped.slice(from))
  return out.all()
}

function showing(titles: Titles): ShowText {
  const names = new Map<string, Named>()
  const namedAs = (id: string): Named | null => {
    const title = titles.get(id)
    if (!title) return null
    const known = names.get(title) ?? {
      title,
      said: new RegExp(`((?<![\\p{L}\\p{N}])${escaped(title)}${CLOSES})${JOINS}$`, 'iu'),
      next: new RegExp(`^${JOINS}(?=${OPENS}${escaped(title)}(?![\\p{L}\\p{N}]))`, 'iu'),
      inBrackets: new RegExp(`^[ \\t]*[([][“"‘'*_\`]*${escaped(title)}[”"’'*_\`]*[)\\]]`, 'iu'),
    }
    names.set(title, known)
    return known
  }
  return whole => {
    if (!titles.size) return whole
    const { ids, end } = idsIn(whole)
    if (!ids.size) return whole
    const text = whole.slice(0, end)
    const isKnown = (id: string) => ids.has(id) && titles.has(id)
    let out = ''
    let from = 0
    for (const { 0: address, index } of text.matchAll(ADDRESS)) {
      out += named(text.slice(from, index), isKnown, namedAs, from === 0) + address
      from = index + address.length
    }
    return out + named(text.slice(from), isKnown, namedAs, from === 0) + whole.slice(end)
  }
}

export const withoutDocumentIds = (text: string, titles: Titles): string => showing(titles)(text)

export function beforeOpenId(text: string): string {
  const before = (at: number) => text.slice(0, at).replace(/(?<![ \t])[ \t]+$/, '')
  const opens = Math.max(...['(', ')', '[', ']'].map(sign => text.lastIndexOf(sign)))
  if ((text[opens] === '(' || text[opens] === '[') && text.length - opens <= GROUP_CHARS + 1 && [OPEN_GROUP, MAY_BECOME_ID].some(form => form.test(text.slice(opens + 1)))) return before(opens)
  let run = text.length
  while (run > 0 && /[\w-]/.test(text.charAt(run - 1))) run--
  const id = text.slice(run).search(OPEN_ID)
  if (id < 0) return text
  const at = run + id
  return before(at - (new RegExp(`${PATH}$`).exec(text.slice(Math.max(0, at - 11), at))?.[0].length ?? 0))
}

export function createWording(db: Queryable, records: Pick<WorkspaceHandle, 'known' | 'list' | 'isOutside' | 'closedIssues' | 'closedDocuments'>, documents: Pick<DocumentsHandle, 'unjudged'>): WordingOf {
  return async (accountId, said, tx) => {
    const q = tx ?? db
    const rest = resting()
    const all = new Set<string>()
    for (const text of said) {
      if (!tx) await rest(text)
      for (const id of idsIn(text).ids) all.add(id)
    }
    const maybe = [...all]
    if (!maybe.length) return { show: text => text, titled: [] }
    const known = await records.known(accountId, maybe, { tx: q })
    const readable = await readableDocuments({ records, documents }, q, accountId, known, { fields: ['title'], tx: q })
    const titles = new Map<string, string | null>([...maybe.filter(id => MADE_BY_LEGAN.test(id)), ...known].map(id => [id, null]))
    for (const { doc } of readable) titles.set(doc.id, safeTitle(doc.title ?? '') || null)
    return { show: showing(titles), titled: [...titles].flatMap(([id, title]) => (title ? [id] : [])) }
  }
}

export const shownBy = (wordingOf: WordingOf): Shown => async (...asked) => (await wordingOf(...asked)).show

export const createShown = (...from: Parameters<typeof createWording>): Shown => shownBy(createWording(...from))
