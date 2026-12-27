import { toast, type TreeMove } from '../../../design-system/index.ts'

const LONGEST = 18
const LONGEST_IN_TREE = 20

export const shortly = (name: string, longest = LONGEST): string => {
  const [first = '', rest] = name.split(': ')
  const short = rest && name.length > longest ? first : name
  return short.length <= longest ? short : `${short.slice(0, longest).toWellFormed().replace(/[\s:,.–-]+\S*$/, '')}…`
}

export const movedToast = (words: string, { replaceKey, undo }: { replaceKey: string; undo?: () => void }): void => {
  toast(words, { replaceKey, ...(undo && { action: 'Undo', onAction: undo }) })
}

type Place = Pick<TreeMove, 'section' | 'parent' | 'before'> & { after: string | null }

const TREE = 'tree-move'

export function movedInTree({ from, to, nameOf, undo }: { from: Place; to: Place; nameOf: (id: string) => string; undo: () => void }): void {
  const short = (id: string) => shortly(nameOf(id), LONGEST_IN_TREE)
  const stays = from.parent === to.parent && (to.parent !== null || from.section === to.section)
  const words = stays && to.before !== null ? `Moved above ${short(to.before)}`
    : stays && to.after !== null ? `Moved below ${short(to.after)}`
      : to.parent !== null ? `Moved into ${short(to.parent)}` : `Moved to ${nameOf(to.section)}`
  movedToast(words, { replaceKey: TREE, undo })
}

export const NOT_UNDONE = 'Couldn’t undo it. Try again.'

export const notMoved = (words = 'Couldn’t move it. Try again.'): void => { toast(words, { tone: 'error', replaceKey: TREE }) }
