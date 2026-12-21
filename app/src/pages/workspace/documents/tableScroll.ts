import { useEffect, useState } from 'react'
import './tableScroll.css'

export function useScrollCue() {
  const [box, setBox] = useState<HTMLElement | null>(null)
  const [more, setMore] = useState(false)
  useEffect(() => {
    if (!box) {
      setMore(false)
      return undefined
    }
    const check = () => setMore(box.scrollLeft + box.clientWidth < box.scrollWidth - 1)
    check()
    const sizes = new ResizeObserver(check)
    sizes.observe(box)
    if (box.firstElementChild) sizes.observe(box.firstElementChild)
    box.addEventListener('scroll', check, { passive: true })
    return () => {
      sizes.disconnect()
      box.removeEventListener('scroll', check)
    }
  }, [box])
  return [setBox, more] as const
}
