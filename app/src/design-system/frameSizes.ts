import { clampSize, loadStored } from './hooks/stored.ts'

export const FRAME_NARROW_FROM = 760
export const FRAME_WIDE_FROM = 900
export const SIDEBAR_ROOMY_FROM = 1280
export interface SidebarSize {
  initial: number
  narrowInitial?: number
  min: number
  max: number
}

export const SIDEBAR_SIZE: SidebarSize = { initial: 244, min: 200, max: 480 }
export const sidebarInitial = ({ initial, narrowInitial }: Pick<SidebarSize, 'initial' | 'narrowInitial'>, windowWidth: number): number =>
  narrowInitial !== undefined && windowWidth < SIDEBAR_ROOMY_FROM ? narrowInitial : initial
export const sidebarKey = (id: string): string => 'legan.sidebar.' + id
export const sidebarHiddenKey = (id: string): string => sidebarKey(id) + '.hidden'

export function storedSidebarWidth(id: string, { initial, min, max }: SidebarSize = SIDEBAR_SIZE): number {
  return loadStored(sidebarHiddenKey(id), false) ? 0 : clampSize(loadStored<number | null>(sidebarKey(id), null) ?? initial, min, max)
}
