import { besideOthers, may } from '../../lib/rights/rights.ts'
import { getState, insert, patch, remove, update } from '../../lib/store.ts'
import { stamped } from '../../lib/when.ts'
import { newLabelId } from './labelIds.ts'

type LabelWords = { name: string; color: string; group: string; description: string }

export function addLabel({ name, color, group, description }: LabelWords): void {
  const { labels, labelMeta } = getState()
  const id = newLabelId(name, labels)
  insert('labels', { id, name, color, group: group || undefined })
  if (!may('labelMeta', 'create')) return
  const order = Math.max(0, ...Object.values(labelMeta).map(m => m.order || 0)) + 1
  update(s => ({ labelMeta: { ...s.labelMeta, [id]: { description, issues: 0, seedCount: 0, applied: 'Never', created: stamped('Jan 15'), order } } }))
}

export function changeLabel(id: string, { name, color, group, description }: LabelWords): void {
  patch('labels', id, { name, color, group: group || undefined })
  update(s => ({ labelMeta: { ...s.labelMeta, [id]: { ...s.labelMeta[id], description } } }))
}

export function dropLabel(id: string): void {
  remove('labels', id)
  update(s => {
    const { [id]: _drop, ...labelMeta } = s.labelMeta
    if (besideOthers(s)) return { labelMeta }
    return { labelMeta, issues: s.issues.map(i => i.labels?.includes(id) ? { ...i, labels: i.labels.filter(x => x !== id) } : i) }
  })
}
