import { placesFrom } from '../places/places.ts'
import { REST } from './owners.ts'

type Addresses = { places: Partial<Record<string, string>>; others: string[]; late: string[] }
export type Door = { app: string; here?: string; origin: string }

export const FRESH_WITHIN_MS = 1000

export const said = (name: string): string => globalThis.document?.querySelector?.<HTMLMetaElement>(`meta[name="${name}"]`)?.content ?? ''
const listIn = (text: string): string[] => text.split(' ').filter(Boolean)
const namedIn = (read: (name: string) => string): Addresses => ({ places: placesFrom(read('legan-places')) ?? {}, others: listIn(read('legan-other-address')), late: listIn(read('legan-late-address')) })
export const tagged = () => namedIn(said)

export function keptAt(origin: string, isAgain: boolean): string {
  const { places, others, late } = tagged()
  const name = said('legan-kept')
  const isListed = [...Object.values(places), ...others, ...late].includes(origin)
  return `${origin}/kept${!isAgain && isListed && /^[0-9a-f]{16}$/.test(name) ? `?v=${name}` : ''}`
}

export function doorsFrom(app: string, { places, others, late }: Addresses): Door[] {
  const doors = [
    ...Object.entries(places).map(([key, origin = '']): Door => ({ app: key, origin, ...(key === app && { here: app }) })),
    ...[...others, ...late].map((origin): Door => ({ app: REST, here: app, origin })),
  ]
  return doors.filter(({ origin }, i) => origin !== location.origin && doors.findIndex(door => door.origin === origin) === i)
}

export async function addressesNow(fetch: (url: string, init: RequestInit) => Promise<{ status: number }>): Promise<Addresses> {
  const res = await fetch('/kept', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(FRESH_WITHIN_MS) })
  const page = res.status === 200 ? await (res as Response).text() : ''
  const { places, others, late } = namedIn(name => new RegExp(`<meta name="${name}" content="([^"]*)"`).exec(page)?.[1] ?? '')
  const isAddress = (origin = '') => URL.canParse(origin) && new URL(origin).protocol === location.protocol && new URL(origin).origin === origin
  return { places: Object.fromEntries(Object.entries(places).filter(([, origin]) => isAddress(origin))), others: others.filter(isAddress), late: late.filter(isAddress) }
}
