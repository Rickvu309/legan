import type { ReactNode } from 'react'

export interface TreeCount {
  icon: string
  count: number
  label: string
}

export interface TreeItem {
  id: string
  label: string
  to?: string
  icon?: string
  count?: number
  countLabel?: string
  counts?: TreeCount[]
  status?: { icon: string; tone?: 'success' | 'warning' | 'info'; label: string; attention: boolean; priority?: boolean }
  unread?: boolean
  children?: TreeItem[]
}

export interface TreeSection {
  id: string
  label?: string
  items: TreeItem[]
  addLabel?: string
  empty?: ReactNode
}

export interface TreeMove {
  id: string
  section: string
  parent: string | null
  before: string | null
}

export interface TreeNode {
  rowKey: string
  id: string
  label: string
  section: string
  parent: string | null
  next: string | null
  depth: number
  level: number
  position: number
  size: number
  open: boolean | undefined
  unreadInside: boolean
  item: TreeItem | undefined
}

export interface TreePlace {
  item: TreeItem
  section: TreeSection
  parent: string | null
  siblings: TreeItem[]
}

export type TreeIndex = Map<string, TreePlace>

export interface TreeDrop {
  move: TreeMove
  into: string | null
  line: { after: string | null, before: string | null, depth: number } | null
}

export type TreeStep = 'up' | 'down' | 'in' | 'out'

export const sectionKey = (id: string) => 'section:' + id

export function indexTree(sections: TreeSection[]): TreeIndex {
  const index: TreeIndex = new Map()
  const visit = (section: TreeSection, siblings: TreeItem[], parent: string | null) => {
    for (const item of siblings) {
      index.set(item.id, { item, section, parent, siblings })
      if (item.children) visit(section, item.children, item.id)
    }
  }
  for (const section of sections) visit(section, section.items, null)
  return index
}

export function holdersOf(index: TreeIndex, id: string | null | undefined): string[] {
  const keys: string[] = []
  const place = id == null ? undefined : index.get(id)
  if (!place) return keys
  for (let parent = place.parent; parent != null; parent = index.get(parent)?.parent ?? null) keys.push(parent)
  keys.push(sectionKey(place.section.id))
  return keys
}

const unreadIn = (items: TreeItem[]): boolean => items.some(item => item.unread || unreadIn(item.children ?? []))

export function flattenTree(sections: TreeSection[], closed: ReadonlySet<string>): TreeNode[] {
  const nodes: TreeNode[] = []
  const size = sections.reduce((sum, section) => sum + (section.label ? 1 : section.items.length), 0)
  let position = 0
  const visit = (section: TreeSection, siblings: TreeItem[], parent: string | null, depth: number) => {
    const top = parent == null && !section.label
    siblings.forEach((item, i) => {
      const children = item.children ?? []
      const open = children.length ? !closed.has(item.id) : undefined
      nodes.push({
        rowKey: item.id, id: item.id, label: item.label, section: section.id, parent, next: siblings[i + 1]?.id ?? null, depth,
        level: depth + (section.label ? 2 : 1), position: top ? ++position : i + 1, size: top ? size : siblings.length,
        open, unreadInside: open === false && unreadIn(children), item,
      })
      if (open) visit(section, children, item.id, depth + 1)
    })
  }
  for (const section of sections) {
    let open = true
    if (section.label) {
      const key = sectionKey(section.id)
      open = !closed.has(key)
      nodes.push({
        rowKey: key, id: section.id, label: section.label, section: section.id, parent: null, next: null, depth: 0,
        level: 1, position: ++position, size, open: section.items.length || section.empty ? open : undefined,
        unreadInside: !open && unreadIn(section.items), item: undefined,
      })
    }
    if (open) visit(section, section.items, null, 0)
  }
  return nodes
}

function isWithin(index: TreeIndex, id: string, ancestor: string) {
  for (let at: string | null = id; at != null; at = index.get(at)?.parent ?? null) if (at === ancestor) return true
  return false
}

export function settleMove(index: TreeIndex, move: TreeMove): TreeMove | null {
  if (move.parent != null && isWithin(index, move.parent, move.id)) return null
  if (move.before !== move.id) return move
  const { siblings } = index.get(move.id)!
  return { ...move, before: siblings[siblings.findIndex(item => item.id === move.id) + 1]?.id ?? null }
}

export function staysPut(index: TreeIndex, move: TreeMove): boolean {
  const place = index.get(move.id)
  if (!place || place.section.id !== move.section || place.parent !== move.parent) return false
  return (place.siblings[place.siblings.findIndex(item => item.id === move.id) + 1]?.id ?? null) === move.before
}

export function dropsAt(nodes: TreeNode[], row: number, at: number, depth: number, id: string): TreeDrop[] {
  const node = nodes[row]
  const intoSection = (head: TreeNode): TreeDrop => ({ move: { id, section: head.section, parent: null, before: null }, into: head.rowKey, line: null })
  const before = (target: TreeNode): TreeDrop => ({
    move: { id, section: target.section, parent: target.parent, before: target.id }, into: null, line: { after: null, before: target.rowKey, depth: target.depth },
  })
  const after = (i: number): TreeDrop[] => {
    const target = nodes[i]
    if (!target) return []
    const next = nodes[i + 1]
    if (!target.item || target.open) {
      if (!next?.item || next.section !== target.section) return target.item ? [] : [intoSection(target)]
      return [{ move: { id, section: next.section, parent: next.parent, before: next.id }, into: null, line: { after: target.rowKey, before: null, depth: next.depth } }]
    }
    const floor = next?.item && next.section === target.section ? next.depth : 0
    const wish = Math.min(target.depth, Math.max(floor, depth))
    let level = target
    for (let j = i; level.depth > wish; j--) if (nodes[j]!.item && nodes[j]!.depth < level.depth) level = nodes[j]!
    return [{ move: { id, section: level.section, parent: level.parent, before: level.next }, into: null, line: { after: target.rowKey, before: null, depth: wish } }]
  }
  if (!node || at < 0) return after(row - 1)
  if (!node.item) return at < .25 && row > 0 ? after(row - 1) : after(row)
  const edge = at < .5 ? [before(node)] : after(row)
  if (at < .25 || at > .75) return edge
  return [{ move: { id, section: node.section, parent: node.id, before: null }, into: node.rowKey, line: null }, ...edge]
}

export function stepMove(sections: TreeSection[], index: TreeIndex, id: string, step: TreeStep): TreeMove | null {
  const place = index.get(id)
  if (!place) return null
  const { siblings, parent, section } = place
  const i = siblings.findIndex(item => item.id === id)
  const s = sections.findIndex(other => other.id === section.id)
  const to = (parent: string | null, before: string | null, target = section.id): TreeMove => ({ id, section: target, parent, before })
  if (step === 'in') return i > 0 ? to(siblings[i - 1]!.id, null) : null
  if (step === 'out') {
    const holder = parent == null ? undefined : index.get(parent)
    return holder ? to(holder.parent, holder.siblings[holder.siblings.indexOf(holder.item) + 1]?.id ?? null) : null
  }
  if (step === 'up') {
    if (i > 0) return to(parent, siblings[i - 1]!.id)
    const previous = parent == null ? sections[s - 1] : undefined
    return previous ? to(null, null, previous.id) : null
  }
  if (i < siblings.length - 1) return to(parent, siblings[i + 2]?.id ?? null)
  const following = parent == null ? sections[s + 1] : undefined
  return following ? to(null, following.items[0]?.id ?? null, following.id) : null
}

export function describeMove(sections: TreeSection[], index: TreeIndex, move: TreeMove, label: string): string {
  const section = sections.find(other => other.id === move.section)
  const parent = move.parent == null ? undefined : index.get(move.parent)?.item
  const others = (parent ? parent.children ?? [] : section?.items ?? []).filter(item => item.id !== move.id)
  const at = move.before == null ? others.length : others.findIndex(item => item.id === move.before)
  return `${index.get(move.id)?.item.label} moved to ${at + 1} of ${others.length + 1} in ${parent?.label ?? section?.label ?? label}`
}

export const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase()
