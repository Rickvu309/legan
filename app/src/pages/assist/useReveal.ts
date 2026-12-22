import { useEffect, useRef, useState } from 'react'
import { reduced } from '../../design-system/index.ts'

const CATCH_UP = 0.18

const whole = (text: string, n: number) => {
  const code = text.charCodeAt(n - 1)
  return code >= 0xd800 && code <= 0xdbff ? n + 1 : n
}

export function useReveal(text: string): string {
  const [, setCount] = useState(text.length)
  const from = useRef(text)
  const shown = useRef(text.length)
  const grows = text.startsWith(from.current) && text.length > from.current.length
  if (from.current !== text) {
    if (!grows) shown.current = text.length
    from.current = text
  }
  useEffect(() => {
    if (shown.current >= text.length || reduced()) {
      shown.current = text.length
      setCount(text.length)
      return
    }
    let frame = requestAnimationFrame(function step() {
      const left = text.length - shown.current
      shown.current = whole(text, shown.current + Math.max(1, Math.ceil(left * CATCH_UP)))
      setCount(shown.current)
      if (shown.current < text.length) frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [text])
  return text.slice(0, shown.current)
}
