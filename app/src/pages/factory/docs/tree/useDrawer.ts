import { useSyncExternalStore } from 'react'

const DRAWER = '(width < 900px)'

const onResize = (changed: () => void) => {
  const list = matchMedia(DRAWER)
  list.addEventListener('change', changed)
  return () => list.removeEventListener('change', changed)
}

export const useDrawer = (): boolean => useSyncExternalStore(onResize, () => matchMedia(DRAWER).matches)
