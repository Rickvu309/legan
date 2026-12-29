import type { Block, HeadingBlock } from '../../../../../shared/index.ts'

type Listener = () => void

export type LiveHeadings = {
  read: () => HeadingBlock[]
  show: (blocks: readonly Block[] | null | undefined) => void
  subscribe: (fn: Listener) => () => void
}

export const headingsOf = (blocks: readonly Block[] | null | undefined): HeadingBlock[] => (blocks ?? []).filter((b): b is HeadingBlock => b.type === 'h' && !!b.text.trim())

const sameHeadings = (a: HeadingBlock[], b: HeadingBlock[]) => a.length === b.length && a.every((heading, i) => {
  const other = b[i]!
  return heading.id === other.id && heading.text === other.text && heading.level === other.level
})

export function createLiveHeadings(blocks?: readonly Block[] | null): LiveHeadings {
  let headings = headingsOf(blocks)
  const listeners = new Set<Listener>()
  return {
    read: () => headings,
    show(next) {
      const found = headingsOf(next)
      if (sameHeadings(headings, found)) return
      headings = found
      for (const fn of listeners) fn()
    },
    subscribe(fn) {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
  }
}
