export function nameFromAddress(address: string | null | undefined): string {
  const local = (address ?? '').split('@')[0] || 'Me'
  const words = local.split(/[._-]+/).filter(Boolean)
  return (words.length ? words : [local]).map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')
}

const plain = (word: string) => word.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase()

export function firstNameAfter(before: { name: string; first?: string | undefined }, name: string): string {
  const words = name.trim().split(/\s+/)
  const first = plain(before.first || before.name.trim().split(/\s+/)[0]!)
  const found = (part: string | undefined) => words.find(word => plain(word) === part)
  return found(first) ?? found(first.split(/[._-]+/).find(Boolean)) ?? words[0]!
}
