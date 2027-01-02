import { officeOpen } from '../../lib/available.ts'
import { productOf } from '../../lib/places/places.ts'
import { getRoute, onRoute } from '../../lib/router.ts'
import { getState } from '../../lib/store.ts'
import { backTo, cameFromFactory } from './backTo.ts'

let lastApp: string | null = null
let lastFactory: string | null = null
const trackApp = () => {
  const p = getRoute().raw
  if (p === '/' || /^\/(settings|login|signup|auth)/.test(p)) return
  lastApp = p
  if (productOf(p)?.home === '/factory') lastFactory = p
}
trackApp()
onRoute(trackApp)

export const wayBack = () => {
  const state = getState()
  return backTo(state, officeOpen(state) ? lastApp : lastFactory, cameFromFactory(document.referrer))
}
