import type { SubagentsFile, SubagentsWish } from '../../../../shared/index.ts'

type Files = readonly SubagentsFile[]

export const OUTSIDE = 'Text from someone else'
export const FILE_GONE = 'A file that is no longer here'

export const goesLine = ({ length }: Files): string => (length === 1 ? '1 file goes along:' : `${length} files go along:`)
export const wentLine = ({ length }: Files): string => (length === 1 ? '1 file went along:' : `${length} files went along:`)

export const hasGoneFile = ({ files = [] }: Pick<SubagentsWish, 'files'>): boolean => files.some(file => 'closed' in file)
export const mayBeSent = (wish: Pick<SubagentsWish, 'text' | 'files'>): boolean => wish.text !== null && !hasGoneFile(wish)
