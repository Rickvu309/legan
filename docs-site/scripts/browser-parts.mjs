export const PAGE_SHARDS = 3
export const PARTS = ['build', '1/3', '2/3', '3/3', 'frame']

export const runnable = name => PARTS.includes(name)

export function pagesOf(pages, part) {
  if (!part || part === 'frame') return part === 'frame' ? [] : pages
  const found = /^([1-9]\d?)\/([1-9]\d?)$/.exec(part ?? '')
  if (!found) throw new Error(`No docs browser part "${part}".`)
  const k = Number(found[1])
  const n = Number(found[2])
  if (k > n) throw new Error(`No docs browser part "${part}".`)
  return pages.filter((_, i) => i % n === k - 1)
}
