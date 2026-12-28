import { keysOf } from './device.ts'
import type { Data } from './records.ts'
import { ASIDE, FORMAT, KEPT_PREFIX, documentPlaces, isData, isKept, readDrafts, readPlace } from './stored.ts'
import type { DraftStorage } from './stored.ts'

type LeftText = { store: 'issueDrafts' | 'composerDrafts' | 'documents' | 'changes'; id: string; text: string }

const WORDS = new Set(['title', 'name', 'text', 'body', 'description', 'notes', 'note', 'heading', 'rows', 'columns', 'subs', 'mine', 'message', 'words', 'acceptNote', 'lesson', 'why'])
const ALL_TYPED = new Set(['notes', 'mine'])
const NOT_TYPED = new Set(['cellHtml', 'base', 'requestId', 'tried'])
const FORM = /^(?:factory:(?:new:(?!feedback)|edit:|review:|result(?:-unsent)?:)|start:)|:unsent$/
const FILES = /:files:unsent$/
const NOT_TEXT = /:(?:extras|stop):unsent$|:sources$/
const LINE: Partial<Record<string, string>> = { h: '## ', li: '- ', ol: '1. ' }

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

type Words = (html: string) => string[]
const wordsIn: Words = html => Array.from(new DOMParser().parseFromString(html, 'text/html').querySelectorAll('[data-line]'), line => line.textContent.trim()).filter(Boolean)

function linesOf(value: unknown, words: Words, field = ''): string[] {
  if (typeof value === 'string') {
    if (field === 'html') return words(value)
    return value.trim() && (WORDS.has(field) || /\s/.test(value.trim())) ? [value] : []
  }
  if (Array.isArray(value)) return value.flatMap(item => (field === 'rows' && Array.isArray(item) ? [item.join(' | ')] : linesOf(item, words, field)))
  if (!isData(value)) return []
  if (typeof value['type'] === 'string' && typeof value['text'] === 'string' && value['text'].trim()) return [(value['type'] === 'check' ? `- [${value['done'] ? 'x' : ' '}] ` : LINE[value['type']] ?? '') + value['text']]
  return Object.entries(value).flatMap(([key, item]) => (NOT_TYPED.has(key) ? [] : linesOf(item, words, typeof item === 'string' && ALL_TYPED.has(field) ? field : key)))
}

export const documentText = (content: unknown, words: Words = wordsIn) => linesOf(content, words).join('\n')

function draftText(id: string, text: string, words: Words): string {
  if (!FORM.test(id)) return text
  const lines = linesOf(parsed(text), words)
  return (FILES.test(id) || id.startsWith('start:') ? [...new Set(lines)] : lines).join('\n') || text
}

const inTurn = (change: unknown): Data[] => (isKept(change) ? [change.data, ...(change.follow ?? []).flatMap(inTurn)] : [])

export function textLeft(storage: DraftStorage, account: string, words: Words = wordsIn): LeftText[] {
  const { issueDrafts = {}, composerDrafts = {} } = readDrafts(storage, account)
  const changes = keysOf(storage).filter(key => key.startsWith(`${KEPT_PREFIX}${account}.`)).flatMap(key => {
    const saved = parsed(storage.getItem(key) ?? '')
    return isData(saved) && saved['format'] === FORMAT && Array.isArray(saved['changes']) ? saved['changes'].filter(isKept) : []
  })
  const all: LeftText[] = [
    ...Object.entries(issueDrafts).map(([id, draft]) => ({ store: 'issueDrafts' as const, id, text: linesOf(draft, words).join('\n') })),
    ...Object.entries(composerDrafts).filter(([id]) => !NOT_TEXT.test(id)).map(([id, draft]) => ({ store: 'composerDrafts' as const, id, text: draftText(id, String(draft), words) })),
    ...documentPlaces(storage, account).flatMap(key => Object.entries(readPlace(storage, key))).map(([slot, kept]) => ({ store: 'documents' as const, id: slot.split(ASIDE)[0]!, text: documentText(kept?.content, words) })),
    ...changes.map(change => ({ store: 'changes' as const, id: `${change.collection}/${change.record}`, text: inTurn(change).flatMap(data => linesOf(data, words)).join('\n') })),
  ]
  return all.filter(({ text }) => text.trim())
}
