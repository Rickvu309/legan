const REACHED = 56

export function watchSections(ids: string[], onSection: (id: string) => void) {
  const sections = ids.map(id => document.getElementById(id)).filter(el => el !== null)
  const [first] = sections
  if (!first) return () => {}
  let frame = 0
  const update = () => {
    frame = 0
    const atEnd = scrollY > 0 && innerHeight + scrollY >= document.documentElement.scrollHeight - 4
    const reached = atEnd ? sections : sections.filter(el => el.getBoundingClientRect().top <= parseFloat(getComputedStyle(el).scrollMarginTop) + REACHED)
    onSection((reached.at(-1) ?? first).id)
  }
  const schedule = () => { frame ||= requestAnimationFrame(update) }
  addEventListener('scroll', schedule, { passive: true, capture: true })
  addEventListener('resize', schedule, { passive: true })
  addEventListener('hashchange', schedule)
  update()
  return () => {
    cancelAnimationFrame(frame)
    removeEventListener('scroll', schedule, { capture: true })
    removeEventListener('resize', schedule)
    removeEventListener('hashchange', schedule)
  }
}
