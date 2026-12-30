import type { Block, Criterion, DecideAsk, DecideResult, FactoryKind, FactorySuggestion, Blueprint, Requirement } from '../../../../../shared/index.ts'
import { getState, patch, remove } from '../../../lib/store.ts'
import { outdated } from '../caseLinks.ts'
import { keepSpecChange, refusal } from '../demoStore.ts'
import { contentMark } from '../mark.ts'
import { applyChange } from './changes.ts'
import { COLLECTION } from './useSuggestions.ts'
import { nowISO } from '../kit/clock.ts'

type Create = (kind: FactoryKind, suggestion: FactorySuggestion) => { id: string; key: string }

type Answer = Omit<DecideResult, 'decision'>

const said = (suggestion: string, outcome: DecideResult['outcome'], more: Partial<Answer> = {}): Answer => ({ suggestion, change: null, outcome, record: null, message: null, ...more })

function decideOne(decision: 'accept' | 'reject', { suggestion: id, changes: only, seen }: DecideAsk, create: Create): Answer[] {
  const suggestion = getState().factorySuggestions?.find(item => item.id === id)
  if (!suggestion) return [said(id, 'blocked', { message: 'This suggestion is gone.' })]
  const at = nowISO()
  const state = decision === 'accept' ? 'accepted' as const : 'rejected' as const
  if (!suggestion.of) {
    if (suggestion.state !== 'open') return [said(id, suggestion.state === 'accepted' ? 'accepted' : 'rejected')]
    if (decision === 'accept' && seen && seen !== contentMark(suggestion.record)) return [said(id, 'blocked', { message: `This changed while you read it: “${suggestion.record?.title}”. Open it again, then decide.` })]
    const problem = decision === 'accept' && outdated(suggestion.record?.checks ?? [], id => getState().requirements?.find(one => one.id === id))
    if (problem) return [said(id, 'blocked', { message: problem })]
    const made = decision === 'accept' ? create(suggestion.kind, suggestion) : null
    patch('factorySuggestions', id, { state, made: made?.id ?? null, updatedAt: at, decidedAt: at })
    return [said(id, state, { record: made && { kind: suggestion.kind, ...made } })]
  }
  const record = getState()[COLLECTION[suggestion.kind]]?.find(item => item.id === suggestion.of)
  if (!record) return [said(id, 'blocked', { message: 'This record was deleted.' })]
  let value: { title: string; body: Block[]; criteria: Criterion[] } = { title: record.title, body: record.body, criteria: 'criteria' in record ? record.criteria : [] }
  const results: Answer[] = []
  const changes = suggestion.changes.map(change => {
    if (change.state !== 'open' || (only && !only.includes(change.id))) return change
    const next = decision === 'accept' ? applyChange(value, change, suggestion.changes) : null
    const outcome = next?.fit === 'stale' ? 'stale' as const : state
    results.push(said(id, outcome, { change: change.id, record: { kind: suggestion.kind, id: record.id, key: record.key } }))
    if (outcome === 'stale') return change
    if (next) value = next.value
    return { ...change, state, decidedAt: at }
  })
  if (decision === 'accept' && results.some(result => result.outcome === 'accepted')) {
    const fields = { title: value.title, body: value.body, ...('criteria' in record && { criteria: value.criteria }), updatedAt: at }
    if (suggestion.kind === 'requirement' || suggestion.kind === 'blueprint') {
      keepSpecChange(record as Requirement | Blueprint, { ...record, ...fields } as Requirement | Blueprint, 'suggestion', null, suggestion.session)
    }
    patch(COLLECTION[suggestion.kind], record.id, fields)
  }
  patch('factorySuggestions', id, { changes, state: changes.some(change => change.state === 'open') ? 'open' : changes.some(change => change.state === 'accepted') ? 'accepted' : 'rejected', updatedAt: at })
  return results
}

type Snapshot = { suggestions: FactorySuggestion[]; texts: { collection: (typeof COLLECTION)[FactoryKind]; id: string; before: object; after: object | null }[]; made: { collection: (typeof COLLECTION)[FactoryKind]; id: string; after: object | null }[] }

const decisions = new Map<string, Snapshot>()

const recordAt = (collection: (typeof COLLECTION)[FactoryKind], id: string): object | null => getState()[collection]?.find(one => one.id === id) ?? null

export function decideSuggestions(id: string, decision: 'accept' | 'reject', items: readonly DecideAsk[], create: Create): DecideResult[] {
  const touched = (getState().factorySuggestions ?? []).filter(suggestion => suggestion.state === 'open' && items.some(item => item.suggestion === suggestion.id))
  const texts = touched.flatMap(({ kind, of }) => {
    const before = of && recordAt(COLLECTION[kind], of)
    return of && before ? [{ collection: COLLECTION[kind], id: of, before, after: before as object | null }] : []
  })
  const results = items.flatMap(item => decideOne(decision, item, create))
  decisions.set(id, {
    suggestions: touched,
    texts: texts.map(text => ({ ...text, after: recordAt(text.collection, text.id) })),
    made: results.flatMap(({ change, outcome, record }) => !change && outcome === 'accepted' && record ? [{ collection: COLLECTION[record.kind], id: record.id, after: recordAt(COLLECTION[record.kind], record.id) }] : []),
  })
  return results.map(result => ({ decision: id, ...result }))
}

export function undoSuggestions(id: string): void {
  const kept = decisions.get(id)
  if (!kept) return
  if ([...kept.texts, ...kept.made].some(item => recordAt(item.collection, item.id) !== item.after)) throw refusal(409, 'undo_too_late', 'This can’t be undone, because the text changed since. Your newer text is kept.')
  for (const { collection, id: one, before, after } of kept.texts) {
    if (after && after !== before && (collection === 'requirements' || collection === 'blueprints')) keepSpecChange(after as Requirement | Blueprint, before as Requirement | Blueprint, 'undo', null, kept.suggestions.find(s => s.of === one)?.session ?? null)
    patch(collection, one, before)
  }
  for (const { collection, id: one } of kept.made) remove(collection, one)
  for (const suggestion of kept.suggestions) patch('factorySuggestions', suggestion.id, suggestion)
  decisions.delete(id)
}
