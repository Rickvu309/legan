export type Box = { left: number; top: number; right: number; bottom: number; width: number; height: number }

const moved = ({ left, top, right, bottom, width, height }: Box, x: number, y: number): Box => ({ left: left + x, top: top + y, right: right + x, bottom: bottom + y, width, height })

export function makePositions() {
  const boxes = new Map<Element, Box>()
  const scrolls = new Map<Element, { x: number; y: number }>()
  const forget = () => {
    boxes.clear()
    scrolls.clear()
  }
  const note = (el: Element) => {
    for (let up = el.parentElement; up && !scrolls.has(up); up = up.parentElement) scrolls.set(up, { x: up.scrollLeft, y: up.scrollTop })
  }
  const box = (el: Element): Box => {
    let known = boxes.get(el)
    if (!known) {
      note(el)
      const { left, top, right, bottom, width, height } = el.getBoundingClientRect()
      boxes.set(el, known = { left, top, right, bottom, width, height })
    }
    return known
  }
  const scrolled = (el: Element) => {
    const was = scrolls.get(el)
    if (!was) return
    const x = el.scrollLeft, y = el.scrollTop
    if (x === was.x && y === was.y) return
    for (const [one, known] of boxes) if (one !== el && el.contains(one)) boxes.set(one, moved(known, was.x - x, was.y - y))
    scrolls.set(el, { x, y })
  }
  return { box, scrolled, forget }
}

export type Positions = ReturnType<typeof makePositions>
