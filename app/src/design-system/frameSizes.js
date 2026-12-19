import { clampSize, loadStored } from './hooks/stored.js'

export const FRAME_NARROW_FROM = 760
export const FRAME_WIDE_FROM = 900
export const SIDEBAR_SIZE = { initial: 244, min: 200, max: 480 }
export const sidebarKey = id => 'legan.sidebar.' + id
export const sidebarHiddenKey = id => sidebarKey(id) + '.hidden'

export function storedSidebarWidth(id, { initial, min, max } = SIDEBAR_SIZE) {
  return loadStored(sidebarHiddenKey(id), false) ? 0 : clampSize(loadStored(sidebarKey(id), initial), min, max)
}
