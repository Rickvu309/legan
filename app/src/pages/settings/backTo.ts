import { officeOpen } from '../../lib/available.ts'
import { otherAddress, productOf } from '../../lib/places/places.ts'

const FACTORY = '/factory'

export function cameFromFactory(referrer: string): boolean {
  const factory = otherAddress(FACTORY)
  return !!factory && referrer.startsWith(factory + '/')
}

export function backTo(state: { officeClosed?: boolean }, last: string | null, fromFactory: boolean): string {
  if (!officeOpen(state)) return last && productOf(last)?.home === FACTORY ? last : FACTORY
  return last || (fromFactory ? FACTORY : '/issues')
}
