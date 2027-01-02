import { useEffect, useRef } from 'react'

let watcher: IntersectionObserver | undefined

const watch = () => watcher ??= new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) target.toggleAttribute('data-offscreen', !isIntersecting)
})

export function ShimmerSheen({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const el = ref.current!
    watch().observe(el)
    return () => watch().unobserve(el)
  }, [])
  return <span ref={ref} className="shimmer-sheen" aria-hidden="true"><span data-text={text} /></span>
}
