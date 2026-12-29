import type { StoryObj } from '@storybook/react-vite'
import { expect, waitFor } from 'storybook/test'
import { settled } from './motion.ts'

const MARKS = 'Ữ Ẫ Ặ'
export const NAME = `${MARKS}: nghị quyết về hạn ngạch gạo`

function lettersIn(box: Element) {
  const walker = box.ownerDocument.createTreeWalker(box, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) if (walker.currentNode.textContent!.includes(MARKS)) return walker.currentNode as Text
  return null
}

function inkOf(text: Text) {
  const doc = text.ownerDocument, style = doc.defaultView!.getComputedStyle(text.parentElement!)
  const context = doc.createElement('canvas').getContext('2d')!
  context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  const ink = context.measureText(text.data)
  const range = doc.createRange()
  range.selectNodeContents(text)
  const line = range.getBoundingClientRect()
  const baseline = (line.top + line.bottom + ink.fontBoundingBoxAscent - ink.fontBoundingBoxDescent) / 2
  return { top: baseline - ink.actualBoundingBoxAscent, bottom: baseline + ink.actualBoundingBoxDescent }
}

export function cutsBetween(text: Text, row: Element) {
  const ink = inkOf(text), cuts: string[] = []
  for (let box = text.parentElement!; box !== row; box = box.parentElement!) {
    const style = box.ownerDocument.defaultView!.getComputedStyle(box)
    if (style.display === 'inline' || style.overflowY === 'visible') continue
    const edge = box.getBoundingClientRect()
    const above = Math.max(0, edge.top - ink.top), below = Math.max(0, ink.bottom - edge.bottom)
    if (above + below > 0) cuts.push(`.${box.className.trim().split(/\s+/).join('.')} (${edge.height.toFixed(2)} px high) cuts ${above.toFixed(2)} px above and ${below.toFixed(2)} px below`)
  }
  return cuts
}

export type Place = { box: string; row: string; height?: number; open?: () => Promise<unknown> }

export const measured = ({ box, row, height, open }: Place): NonNullable<StoryObj['play']> => async ({ canvasElement }) => {
  const doc = canvasElement.ownerDocument
  await open?.()
  const text = await waitFor(() => {
    const found = [...doc.querySelectorAll(box)].filter(one => one.checkVisibility() && one.closest(row)).map(lettersIn).find(one => one)
    expect(found, `${box} shows the name`).toBeTruthy()
    return found!
  }, { timeout: 8000 })
  await doc.fonts.ready
  await settled(doc)
  const holder = text.parentElement!.closest(row)!
  if (height) await waitFor(() => expect(holder.getBoundingClientRect().height, 'the height of the row').toBe(height))
  const high = holder.getBoundingClientRect().height
  const cuts = cutsBetween(text, holder)
  await expect(cuts.length, `${cuts.join('; ')}; the row is ${high.toFixed(2)} px high`).toBe(0)
  await expect(high, `the row is ${high.toFixed(2)} px high`).toBe(height ?? highWhenCut(text, holder))
}

function highWhenCut(text: Text, row: Element) {
  const box = text.parentElement!.closest<HTMLElement>('span')!
  box.style.overflow = 'hidden'
  const high = row.getBoundingClientRect().height
  box.style.overflow = ''
  return high
}
