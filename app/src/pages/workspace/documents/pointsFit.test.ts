import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fitPoints } from './pointsFit.ts'

const FONT = 22.4, LINE = FONT * 1.4, GAP = 19.2, ROOM = 468.4, FOOT = 25.8

function drawn(lines: number[], editable: boolean, lineHeight?: string) {
  const list = { scale: '', dataset: {} as Record<string, string>, children: [] as unknown[], scrollTop: 0, offsetTop: 180 }
  const size = () => Number(list.scale || 1)
  const more = { textContent: '' }
  const points = lines.map((count, i) => {
    const field = { style: { height: '' }, get scrollHeight() { return Math.round(count * LINE * size()) } }
    const exact = () => editable && field.style.height !== 'auto' ? parseFloat(field.style.height) : count * LINE * size()
    const top = (): number => points.slice(0, i).reduce((sum, point) => sum + point.exact() + GAP * size(), 0)
    return {
      field, exact, dataset: {} as Record<string, string>, contains: () => false,
      get offsetTop() { return Math.round(list.offsetTop + top()) },
      get offsetHeight() { return Math.round(exact()) },
      bottom: () => top() + exact(),
    }
  })
  Object.assign(list, {
    children: points,
    querySelectorAll: () => editable ? points.map(point => point.field) : [],
    style: {
      get length() { return list.scale ? 1 : 0 },
      setProperty: (_name: string, value: string) => { list.scale = value },
      removeProperty: () => { list.scale = '' },
    },
  })
  Object.defineProperties(list, {
    scrollHeight: { get: () => Math.round(points.at(-1)!.bottom()) },
    clientHeight: { get: () => Math.round(Math.min(points.at(-1)!.bottom(), ROOM - (more.textContent ? FOOT : 0))) },
  })
  for (const point of points) point.field.style.height = point.field.scrollHeight + 'px'
  Object.assign(globalThis, { document: { activeElement: null }, getComputedStyle: () => ({ lineHeight: lineHeight ?? LINE * size() + 'px' }) })
  fitPoints(list as unknown as HTMLElement, more as unknown as HTMLElement, editable)
  return { more: more.textContent, scale: list.scale, end: points.map(point => point.bottom()) }
}

test('points that don’t fit are counted the same while editing as in Present', () => {
  const [shown, edited] = [false, true].map(editable => drawn(Array.from({ length: 30 }, () => 1), editable)) as [ReturnType<typeof drawn>, ReturnType<typeof drawn>]
  assert.equal(shown.more, '+15 points')
  assert.equal(edited.more, '+15 points')
})

test('points get the same size and end at the same place while editing as in Present, with long points too', () => {
  for (const lines of [Array.from({ length: 12 }, () => 1), [2, 1, 3, 1, 1, 2, 1, 1], [1, 1, 1], Array.from({ length: 16 }, () => 1)]) {
    const [shown, edited] = [false, true].map(editable => drawn(lines, editable)) as [ReturnType<typeof drawn>, ReturnType<typeof drawn>]
    assert.deepEqual([edited.scale, edited.more], [shown.scale, shown.more], `${lines}`)
    shown.end.forEach((end, i) => assert.ok(Math.abs(end - edited.end[i]!) < .01, `${lines}: point ${i + 1}`))
  }
})

test('a line height the browser gives as a word still gives every point its height', () => {
  const { more, scale, end } = drawn([1, 2, 1], true, 'normal')
  assert.deepEqual([more, scale], ['', ''])
  assert.deepEqual(end.map(Math.round), [31, 113, 163])
})
