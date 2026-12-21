import { slugText } from '../../lib/address.ts'

export const newLabelId = (name: string, labels: readonly { id: string }[]): string => {
  const base = slugText(name) || 'label'
  let id = base, n = 2
  while (labels.some(l => l.id === id)) id = base + '-' + n++
  return id
}
