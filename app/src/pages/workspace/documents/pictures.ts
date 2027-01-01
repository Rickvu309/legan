type Held = { id: string; type: string; file?: string }
export type Stored = { file: string; width: number; height: number }

const SIDE = 100_000
const TALLEST = 640
const WIDEST_RATIO = 20
const UNKNOWN = { width: 640, ratio: 4 / 3 }

export const isLocal = (file: string): boolean => file.startsWith('blob:') || file.startsWith('data:image/')

export const isWaiting = (block: Held): boolean => block.type === 'picture' && !block.file

export const sentOf = <B extends Held>(blocks: B[]): B[] => (blocks.some(isWaiting) ? blocks.filter(block => !isWaiting(block)) : blocks)

type Sending = { state: 'uploading' | 'failed' | 'done'; again: boolean }
export const isUnkept = (blocks: readonly Held[], uploads: Readonly<Record<string, Sending>>): boolean => blocks.some(block => {
  const upload = isWaiting(block) && uploads[block.id]
  return !!upload && (upload.state !== 'failed' || upload.again)
})

export function withWaiting<B extends Held>(next: B[], now: readonly B[]): B[] {
  const has = new Set(next.map(block => block.id))
  const missing = now.filter(block => isWaiting(block) && !has.has(block.id))
  if (!missing.length) return next
  const out = [...next]
  for (const block of missing) {
    const above = now.slice(0, now.indexOf(block)).findLast(one => out.some(({ id }) => id === one.id))
    out.splice(above ? out.findIndex(({ id }) => id === above.id) + 1 : 0, 0, block)
  }
  return out
}

export function filled<B extends Held>(blocks: B[], stored: ReadonlyMap<string, Stored>): B[] {
  const wants = (block: B) => isWaiting(block) && stored.has(block.id)
  return blocks.some(wants) ? blocks.map(block => (wants(block) ? { ...block, ...stored.get(block.id) } : block)) : blocks
}

const side = (value: unknown): number => (typeof value === 'number' && value >= 1 ? Math.min(value, SIDE) : 0)

export function boxOf(width: unknown, height: unknown): { width: number; ratio: number } {
  const wide = side(width), high = side(height)
  if (!wide || !high) return UNKNOWN
  const ratio = Math.min(WIDEST_RATIO, Math.max(1 / WIDEST_RATIO, wide / high))
  return { width: Math.min(wide, TALLEST * ratio), ratio }
}

export const pictureWords = (alt: string | undefined): string => (alt?.trim() ? `[Picture: ${alt.trim()}]` : '[Picture]')
