import feature from './feature.json'

export const storeKey = 'feature:' + feature.key

const STATUS_CYCLE = ['in-progress', 'todo', 'in-review', 'done']
const PRIORITY_CYCLE = ['high', 'medium', 'low', 'urgent']

export function data(state) {
  const rows = state.projects.slice(0, 4).map((project, index) => ({
    id: project.id,
    name: project.name,
    status: STATUS_CYCLE[index % STATUS_CYCLE.length],
    priority: PRIORITY_CYCLE[index % PRIORITY_CYCLE.length],
    updated: project.target || 'Jan 15',
  }))
  return { [storeKey]: rows }
}

export function fresh() {
  return { [storeKey]: [] }
}
