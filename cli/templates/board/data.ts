import type { AppState } from '../../lib/store.ts'
import { update } from '../../lib/store.ts'
import feature from './feature.json' with { type: 'json' }

export type Card = {
  id: string
  code: string
  title: string
  status: string
  priority: string
  assignee: string | null
}

export const storeKey = 'feature:' + feature.key

const INITIAL_STAGES = ['todo', 'in-progress', 'in-review', 'done']
const INITIAL_PRIORITIES = ['medium', 'high', 'urgent', 'low']

type FeatureState = AppState & { [key: string]: Card[] }

export const cardsOf = (state: AppState) => (state as FeatureState)[storeKey]!

export function setCards(change: (cards: Card[]) => Card[]) {
  update(state => ({ [storeKey]: change(cardsOf(state)) }))
}

export function data(state: AppState) {
  const people = state.people.map(person => person.id)
  const cards: Card[] = state.projects.slice(0, 4).map((project, index) => ({
    id: project.id,
    code: feature.key.slice(0, 3).toUpperCase() + '-' + (index + 1),
    title: project.name,
    status: INITIAL_STAGES[index % INITIAL_STAGES.length]!,
    priority: INITIAL_PRIORITIES[index % INITIAL_PRIORITIES.length]!,
    assignee: people[index % people.length] ?? null,
  }))
  return { [storeKey]: cards }
}

export function fresh() {
  return { [storeKey]: [] }
}
