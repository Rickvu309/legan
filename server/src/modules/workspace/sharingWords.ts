const SHARING_WORDS = ['Only me', 'Only you', 'Restricted', 'Workspace']

const plain = (word: string) => word.trim().toLowerCase()
const reserved = new Set(SHARING_WORDS.map(plain))

export const isSharingWord = (id: string): boolean => reserved.has(plain(id))
