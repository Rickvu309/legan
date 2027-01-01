import type { SubagentsFile, SubagentsTalkMessage, SubagentsWish } from '../../../../shared/index.ts'

type Files = readonly SubagentsFile[]

export const OUTSIDE = 'Text from someone else'
export const FILE_GONE = 'A file that is no longer here'

export const goesLine = ({ length }: Files): string => (length === 1 ? '1 file goes along:' : `${length} files go along:`)
const wentLine = ({ length }: Files): string => (length === 1 ? '1 file went along:' : `${length} files went along:`)
const ofLine = ({ length }: Files): string => (length === 1 ? '1 file belongs to this message:' : `${length} files belong to this message:`)
export const lineFor = (state: SubagentsTalkMessage['filesState']): ((files: Files) => string) => (state === 'went' ? wentLine : state === 'waits' ? goesLine : ofLine)

export const hasGoneFile = ({ files = [] }: Pick<SubagentsWish, 'files'>): boolean => files.some(file => 'closed' in file)
export const mayBeSent = (wish: Pick<SubagentsWish, 'text' | 'files'>): boolean => wish.text !== null && !hasGoneFile(wish)
