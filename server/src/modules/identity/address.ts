import rules from './address.json' with { type: 'json' }

export const RESERVED: ReadonlySet<string> = new Set(rules.reserved)
export const SLUG_MIN: number = rules.minLength
export const SLUG_MAX: number = rules.maxLength

const SHAPE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/

export const clean = (text: string): string =>
  text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

function fit(base: string): string {
  const long = base.length < SLUG_MIN ? base + rules.shortSuffix : base
  return long.slice(0, SLUG_MAX).replace(/-+$/, '')
}

export function slugFromName(name: string, email: string): string {
  const domain = (email.split('@')[1] ?? '').split('.')[0] ?? ''
  const base = clean(name) || clean(domain)
  return base ? fit(base) : rules.fallback
}

export const slugFromText = (text: string): string | null => {
  const base = clean(text)
  return base ? fit(base) : null
}

export type SlugProblem = 'slug_invalid' | 'slug_reserved'

export function checkSlug(slug: string): SlugProblem | null {
  if (slug.length < SLUG_MIN || slug.length > SLUG_MAX || !SHAPE.test(slug)) return 'slug_invalid'
  if (RESERVED.has(slug)) return 'slug_reserved'
  return null
}

export function numbered(slug: string, n: number): string {
  const tail = String(n)
  return slug.slice(0, SLUG_MAX - tail.length).replace(/-+$/, '') + tail
}
