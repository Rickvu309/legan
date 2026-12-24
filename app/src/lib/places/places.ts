import { PRODUCTS, type Product } from './products.ts'

type Places = Partial<Record<string, string>>

export function productOf(path: string): Product | null
export function productOf<P extends Pick<Product, 'pages'>>(path: string, products: readonly P[]): P | null
export function productOf(path: string, products: readonly Pick<Product, 'pages'>[] = PRODUCTS): Pick<Product, 'pages'> | null {
  const first = path.split(/[?#]/)[0]!.split('/').find(Boolean)
  if (first === undefined) return null
  return products.find(({ pages }) => pages !== '*' && pages.includes(first)) ?? products.find(({ pages }) => pages === '*') ?? null
}

const TAG = 'legan-places'

export const placesTag = (places: Places): string => `<meta name="${TAG}" content="${Object.entries(places).map(([place, origin]) => `${place}=${origin}`).join(' ')}">`

export function placesFrom(text: string | null | undefined): Places | null {
  const pairs = [...(text ?? '').matchAll(/([\w-]+)=(\S+)/g)].map(([, place, origin]) => [place, origin] as const)
  return pairs.length ? Object.fromEntries(pairs) : null
}

let places: Places | null = null
let site: string | null = null

export function readPlaces(): void {
  const said = (name: string) => globalThis.document?.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content
  places = placesFrom(said(TAG))
  site = (places && said('legan-other-address')?.split(' ')[0]) || null
}

export const homeHere = (): string => PRODUCTS.find(({ key }) => places?.[key] === location.origin)?.home ?? ''

export function otherAddress(path: string): string | null {
  const place = productOf(path)?.key
  const origin = place && places?.[place]
  return origin && origin !== location.origin ? origin : null
}

export const chooseAddress = (slug: string): string | null => site && `${site}/${slug}?choose`
