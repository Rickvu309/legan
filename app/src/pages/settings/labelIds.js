import { slugText } from '../../lib/address.js'

export const newLabelId = (name, labels) => {
  const base = slugText(name) || 'label'
  let id = base, n = 2
  while (labels.some(l => l.id === id)) id = base + '-' + n++
  return id
}
