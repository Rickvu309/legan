import type { SpecRevision } from '../../../../../shared/index.ts'

const amount = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function whatChanged(before: SpecRevision | undefined, now: Pick<SpecRevision, 'title' | 'criteria' | 'requirements' | 'mark'>): string {
  if (!before) return 'First revision'
  const old = new Map(before.criteria.map(one => [one.id, one.text]))
  const added = now.criteria.filter(one => !old.has(one.id)).length
  const edited = now.criteria.filter(one => old.has(one.id) && old.get(one.id) !== one.text).length
  const removed = before.criteria.filter(one => !now.criteria.some(other => other.id === one.id)).length
  const pins = (list: SpecRevision['requirements']) => JSON.stringify(list.map(pin => [pin.id, pin.revision]).toSorted())
  const parts = [
    before.title.trim() !== now.title.trim() && 'new title',
    added && `${amount(added, 'criterion', 'criteria')} added`,
    edited && `${amount(edited, 'criterion', 'criteria')} edited`,
    removed && `${amount(removed, 'criterion', 'criteria')} removed`,
    pins(before.requirements) !== pins(now.requirements) && 'requirements changed',
  ].filter(part => typeof part === 'string')
  const words = parts.join(', ') || (before.mark === now.mark ? 'no change in the text' : 'text edited')
  return words.charAt(0).toUpperCase() + words.slice(1)
}
