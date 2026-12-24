import { PRODUCTS, type Product } from './products.ts'

type Places = Partial<Record<string, string>>

export function placeOf(path: string, products: readonly Pick<Product, 'key' | 'pages'>[] = PRODUCTS): string | null {
  const first = path.split(/[?#]/)[0]!.split('/').find(Boolean)
  if (first === undefined) return null
  return (products.find(({ pages }) => pages !== '*' && pages.includes(first)) ?? products.find(({ pages }) => pages === '*'))?.key ?? null
}

const TAG = 'legan-places'

export const placesTag = (places: Places): string => `<meta name="${TAG}" content="${Object.entries(places).map(([place, origin]) => `${place}=${origin}`).join(' ')}">`

export function placesFrom(text: string | null | undefined): Places | null {
  const pairs = [...(text ?? '').matchAll(/([\w-]+)=(\S+)/g)].map(([, place, origin]) => [place, origin] as const)
  return pairs.length ? Object.fromEntries(pairs) : null
}

let places: Places | null = null

export function readPlaces(): void {
  places = placesFrom(globalThis.document?.querySelector<HTMLMetaElement>(`meta[name="${TAG}"]`)?.content)
}

export const homeHere = (): string => PRODUCTS.find(({ key }) => places?.[key] === location.origin)?.home ?? ''

export function otherAddress(path: string): string | null {
  const place = placeOf(path)
  const origin = place && places?.[place]
  return origin && origin !== location.origin ? origin : null
}
