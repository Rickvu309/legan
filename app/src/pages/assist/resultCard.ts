import type { Block, Doc, ProposedIssue, Slide, VersionCheck, VersionChecks } from '../../../../shared/index.ts'

export type ResultItem = {
  id: string
  title: string | undefined
  kind: 'deck' | 'document'
  did?: string | undefined
  n?: number | undefined
  created?: boolean | undefined
  applied?: boolean | undefined
  why?: string | undefined
  unchecked?: boolean | undefined
  checks?: VersionChecks | undefined
  proposals?: ProposedIssue[] | undefined
  restored?: { from: number; by: string | null } | undefined
  used?: { by: string | null } | undefined
}

export type Outcome = 'linked' | 'created' | 'updated' | 'kept' | 'restored' | 'used'

type Said = { changes: number | null; restorer: string | null; edited?: number | null }

type OutcomeRow = {
  words: (item: ResultItem, said: Said) => (string | false | undefined)[]
  countsChanges?: true
  explains?: true
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export const OUTCOME: Record<Outcome, OutcomeRow> = {
  linked: { words: item => [item.did] },
  restored: { words: (item, { restorer }) => ['Replaced', restorer ? `${restorer} restored version ${item.restored!.from}` : `Version ${item.restored!.from} was restored`] },
  used: { words: (item, { restorer }) => ['Applied', restorer ? `${restorer} used version ${item.n}` : `Version ${item.n} was used`] },
  kept: { words: item => [`Kept as version ${item.n}`, !item.why && 'Not applied'], explains: true },
  created: { words: item => ['Created', `Version ${item.n}`] },
  updated: { words: (item, { changes }) => ['Updated', (changes ?? 0) > 0 && plural(changes!, 'change'), `Version ${item.n}`], countsChanges: true },
}

const KIND: Record<ResultItem['kind'], { label: string; icon: string }> = { document: { label: 'Document', icon: 'docRow' }, deck: { label: 'Deck', icon: 'deck' } }

export const kindOf = (kind: string): { label: string; icon: string } => KIND[kind as ResultItem['kind']] ?? KIND.document

export function outcomeOf(item: ResultItem): Outcome {
  if (item.n == null) return 'linked'
  if (item.restored) return 'restored'
  if (item.used) return 'used'
  if (item.applied === false) return 'kept'
  return item.created ? 'created' : 'updated'
}

export function resultLine(item: ResultItem, said: Said): string[] {
  const words = said.edited == null ? OUTCOME[outcomeOf(item)].words(item, said) : [`Edited to version ${said.edited}`]
  return [kindOf(item.kind).label, ...words, item.unchecked && 'Check not finished'].filter((x): x is string => Boolean(x))
}

export const placeOf = (check: VersionCheck): string => [check.where, check.source].filter(Boolean).join(': ')

export const explains = (item: ResultItem): string | null => OUTCOME[outcomeOf(item)].explains && item.why ? item.why : null

const READ: ReadonlySet<string> = new Set(['p', 'li', 'ol', 'check', 'quote', 'callout', 'h'])
const ITEM: ReadonlySet<string> = new Set(['li', 'ol', 'check'])
const heading = (type: string) => type === 'h' || /^h[1-6]$/.test(type)
const plain = (text: string) => text.replace(/\s+/g, ' ').trim()
const same = (a: string, b: string) => plain(a).toLowerCase() === plain(b).toLowerCase()

export type PreviewLine = { text: string; as: 'heading' | 'item' | 'text' }

const lineAs = (type: string): PreviewLine['as'] => heading(type) ? 'heading' : ITEM.has(type) ? 'item' : 'text'

export function previewLines(doc: Pick<Doc, 'title' | 'body'>, most = 7): PreviewLine[] {
  const blocks: readonly Block[] = Array.isArray(doc.body) ? doc.body : []
  const lines: PreviewLine[] = []
  let lead = true
  for (const block of blocks) {
    const text = 'text' in block && typeof block.text === 'string' ? plain(block.text) : ''
    if (!text) continue
    const repeatsTitle = lead && heading(block.type) && same(text, doc.title ?? '')
    lead = false
    if (repeatsTitle || !(READ.has(block.type) || heading(block.type))) continue
    lines.push({ text, as: lineAs(block.type) })
    if (lines.length >= most) break
  }
  return lines
}

export type Cover = { slide: Pick<Slide, 'layout' | 'title' | 'body'>; count: number }

export function coverOf(doc: Pick<Doc, 'slides'>): Cover | null {
  const slides = Array.isArray(doc.slides) ? doc.slides : []
  const first = slides[0]
  return first ? { slide: { layout: first.layout, title: plain(first.title ?? ''), body: plain((first.body ?? '').split('\n').find(line => line.trim()) ?? '') }, count: slides.length } : null
}

type Made = { document?: string | undefined; n?: number | undefined; applied?: boolean | undefined; reason?: string | undefined; restoredFrom?: number | null | undefined }

type Numbered = Made & { n: number }

function textAt(mine: readonly Numbered[], before = Infinity): Numbered | undefined {
  let at = mine.filter(v => v.applied !== false && v.n < before).reduce<Numbered | undefined>((a, b) => (a && a.n > b.n ? a : b), undefined)
  while (at?.reason === 'restore' && at.restoredFrom != null && at.restoredFrom < at.n) {
    const from: number = at.restoredFrom
    at = mine.find(v => v.n === from) ?? { n: from }
  }
  return at
}

const versionsOf = (versions: readonly Made[] | null | undefined, id: string) => (versions ?? []).filter((v): v is Numbered => v.document === id && v.n != null)

export const textVersion = (versions: readonly Made[] | null | undefined, id: string): number | null => textAt(versionsOf(versions, id))?.n ?? null

export function editedFrom(versions: readonly Made[] | null | undefined, id: string): number | null {
  const mine = versionsOf(versions, id).toSorted((a, b) => b.n - a.n)
  const known = mine.filter((v, i) => v.n === mine[0]!.n - i)
  let at = textAt(known)
  while (at?.reason === 'saved') at = textAt(known, at.n)
  return at?.n ?? null
}
