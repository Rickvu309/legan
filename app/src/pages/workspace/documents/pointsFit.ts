import { pointsMore } from './tableEdits.ts'

const POINTS_FLOOR = 10 / 16.8
const POINTS_STEPS = 12

function fitLines(fields: HTMLTextAreaElement[]) {
  for (const field of fields) field.style.height = 'auto'
  const heights = fields.map(field => {
    const line = parseFloat(getComputedStyle(field).lineHeight)
    return line ? Math.max(1, Math.round(field.scrollHeight / line)) * line : field.scrollHeight
  })
  fields.forEach((field, i) => { field.style.height = heights[i] + 'px' })
}

export function fitPoints(list: HTMLElement, more: HTMLElement, editable: boolean) {
  const points = [...list.children] as HTMLElement[]
  const fields = [...list.querySelectorAll('textarea')]
  const fits = () => list.scrollHeight <= list.clientHeight + 1
  const scale = (step: number) => {
    list.style.setProperty('--dk-points-scale', String(1 - (1 - POINTS_FLOOR) * step / POINTS_STEPS))
    fitLines(fields)
    return fits()
  }
  const { scrollTop } = list
  if (list.style.length || more.textContent) {
    more.textContent = ''
    delete list.dataset['over']
    for (const point of points) delete point.dataset['off']
    list.style.removeProperty('--dk-points-scale')
  }
  fitLines(fields)
  if (!list.clientHeight || fits()) return
  for (let step = 1; step <= POINTS_STEPS; step++) if (scale(step)) return
  more.textContent = pointsMore(points.length)
  const room = list.offsetTop + list.clientHeight + 1
  const off = points.filter(point => point.offsetTop + point.offsetHeight > room)
  more.textContent = pointsMore(off.length)
  list.dataset['over'] = ''
  if (!editable) for (const point of off) point.dataset['off'] = ''
  const at = points.find(point => point.contains(document.activeElement))
  const top = at ? at.offsetTop - list.offsetTop : 0
  list.scrollTop = at ? Math.min(top, Math.max(scrollTop, top + at.offsetHeight - list.clientHeight)) : scrollTop
}
