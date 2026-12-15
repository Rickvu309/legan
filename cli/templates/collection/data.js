import feature from './feature.json'

export const storeKey = 'feature:' + feature.key

export function data(state) {
  const items = state.projects.slice(0, 3).map(({ id, name }) => ({ id, name }))
  return { [storeKey]: items }
}

export function fresh() {
  return { [storeKey]: [] }
}
