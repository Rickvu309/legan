import { useSyncExternalStore } from 'react'

const TOUCH = 'not all and (hover: hover) and (pointer: fine)'

function listen(changed: () => void) {
  const query = matchMedia(TOUCH)
  query.addEventListener('change', changed)
  return () => query.removeEventListener('change', changed)
}

export const useTouch = (): boolean => useSyncExternalStore(listen, () => matchMedia(TOUCH).matches, () => false)
