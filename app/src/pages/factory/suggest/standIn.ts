import type { Block, Criterion, DecideAsk, DecideResult, FactoryKind, FactorySuggestion } from '../../../../../shared/index.ts'
import { getState, patch } from '../../../lib/store.ts'
import { applyChange } from './changes.ts'
import { COLLECTION } from './useSuggestions.ts'

type Create = (kind: FactoryKind, suggestion: FactorySuggestion) => { id: string; key: string }

const said = (suggestion: string, outcome: DecideResult['outcome'], more: Partial<DecideResult> = {}): DecideResult => ({ suggestion, change: null, outcome, record: null, message: null, ...more })

function decideOne(decision: 'accept' | 'reject', { suggestion: id, changes: only }: DecideAsk, create: Create): DecideResult[] {
  const suggestion = getState().factorySuggestions?.find(item => item.id === id)
  if (!suggestion) return [said(id, 'blocked', { message: 'This suggestion is gone.' })]
  const at = new Date().toISOString()
  const state = decision === 'accept' ? 'accepted' as const : 'rejected' as const
  if (!suggestion.of) {
    if (suggestion.state !== 'open') return [said(id, suggestion.state === 'accepted' ? 'accepted' : 'rejected')]
    const made = decision === 'accept' ? create(suggestion.kind, suggestion) : null
    patch('factorySuggestions', id, { state, made: made?.id ?? null, updatedAt: at, decidedAt: at })
    return [said(id, state, { record: made && { kind: suggestion.kind, ...made } })]
  }
  const record = getState()[COLLECTION[suggestion.kind]]?.find(item => item.id === suggestion.of)
  if (!record) return [said(id, 'blocked', { message: 'This record was deleted.' })]
  let value: { title: string; body: Block[]; criteria: Criterion[] } = { title: record.title, body: record.body, criteria: 'criteria' in record ? record.criteria : [] }
  const results: DecideResult[] = []
  const changes = suggestion.changes.map(change => {
    if (change.state !== 'open' || (only && !only.includes(change.id))) return change
    const next = decision === 'accept' ? applyChange(value, change, suggestion.changes) : null
    const outcome = next?.fit === 'stale' ? 'stale' as const : state
    results.push(said(id, outcome, { change: change.id, record: { kind: suggestion.kind, id: record.id, key: record.key } }))
    if (outcome === 'stale') return change
    if (next) value = next.value
    return { ...change, state, decidedAt: at }
  })
  if (decision === 'accept') patch(COLLECTION[suggestion.kind], record.id, { title: value.title, body: value.body, ...('criteria' in record && { criteria: value.criteria }), updatedAt: at })
  patch('factorySuggestions', id, { changes, state: changes.some(change => change.state === 'open') ? 'open' : changes.some(change => change.state === 'accepted') ? 'accepted' : 'rejected', updatedAt: at })
  return results
}

export const decideSuggestions = (decision: 'accept' | 'reject', items: readonly DecideAsk[], create: Create): DecideResult[] => items.flatMap(item => decideOne(decision, item, create))
