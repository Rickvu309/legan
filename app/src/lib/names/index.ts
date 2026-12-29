export function nameFromAddress(address: string | null | undefined): string {
  const local = (address ?? '').split('@')[0] || 'Me'
  const words = local.split(/[._-]+/).filter(Boolean)
  return (words.length ? words : [local]).map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')
}
