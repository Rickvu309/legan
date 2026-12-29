import { readUpdate } from '../activity/index.ts'
import { keysOf } from './device.ts'
import type { Data } from './records.ts'
import { ASIDE, FORMAT, KEPT_PREFIX, documentPlaces, isData, isKept, readDrafts, readPlace } from './stored.ts'
import type { DraftStorage } from './stored.ts'
import { documentText, linesOf, wordsIn, type Words } from './typedText.ts'

type LeftText = { store: 'issueDrafts' | 'composerDrafts' | 'documents' | 'changes'; id: string; text: string }

const FORM = /^(?:factory:(?:new:(?!feedback)|edit:|field:|review:|result(?:-unsent)?:)|start:)|:unsent$/
const FILES = /:files:unsent$/
const NOT_TEXT = /:(?:extras|stop):unsent$|:sources$/

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function draftText(id: string, text: string, words: Words): string {
  if (id.startsWith('activity:update:')) return readUpdate(text)?.lines.join('\n') ?? ''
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
