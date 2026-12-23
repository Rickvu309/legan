import { useSyncExternalStore } from 'react'

const TOUCH = '(hover: none)'

function listen(changed: () => void) {
  const query = matchMedia(TOUCH)
  query.addEventListener('change', changed)
  return () => query.removeEventListener('change', changed)
}

export const useTouch = (): boolean => useSyncExternalStore(listen, () => matchMedia(TOUCH).matches, () => false)
