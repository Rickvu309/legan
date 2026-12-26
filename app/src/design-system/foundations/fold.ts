export const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase()
export const asTyped = (text: string) => text.normalize('NFC').toLowerCase()
export const findsIn = (query: string) => {
  const bare = fold(query)
  return (text: string) => bare !== '' && fold(text).includes(bare)
}
