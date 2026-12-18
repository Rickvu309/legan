import feature from './feature.json'

export const storeKey = 'feature:' + feature.key

const INITIAL_STAGES = ['todo', 'in-progress', 'in-review', 'done']
const INITIAL_PRIORITIES = ['medium', 'high', 'urgent', 'low']

export function data(state) {
  const people = state.people.map(person => person.id)
  const cards = state.projects.slice(0, 4).map((project, index) => ({
    id: project.id,
    code: feature.key.slice(0, 3).toUpperCase() + '-' + (index + 1),
    title: project.name,
    status: INITIAL_STAGES[index % INITIAL_STAGES.length],
    priority: INITIAL_PRIORITIES[index % INITIAL_PRIORITIES.length],
    assignee: people[index % people.length] ?? null,
  }))
  return { [storeKey]: cards }
}

export function fresh() {
  return { [storeKey]: [] }
}
