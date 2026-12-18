import feature from './feature.json'

export const storeKey = 'feature:' + feature.key

const STATUSES = ['Active', 'Review', 'Planned']

export function data(state) {
  const items = state.projects.slice(0, 3).map(({ id, name }, index) => ({
    id,
    name,
    status: STATUSES[index % STATUSES.length],
  }))
  return { [storeKey]: items }
}

export function fresh() {
  return { [storeKey]: [] }
}
