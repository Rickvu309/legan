type Place = 'factory' | 'task'
type Places = Partial<Record<string, string>>

export const FACTORY_PAGES: ReadonlySet<string> = new Set(['factory', 'requirement', 'blueprint', 'work-order', 'test-case', 'test-run', 'feedback', 'theme'])

export function placeOf(path: string): Place | null {
  const first = path.split(/[?#]/)[0]!.split('/').find(Boolean)
  return first === undefined ? null : FACTORY_PAGES.has(first) ? 'factory' : 'task'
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

export const appHere = (): Place | null => (['factory', 'task'] as const).find(place => places?.[place] === location.origin) ?? null

export function otherAddress(path: string): string | null {
  const place = placeOf(path)
  const origin = place && places?.[place]
  return origin && origin !== location.origin ? origin : null
}
