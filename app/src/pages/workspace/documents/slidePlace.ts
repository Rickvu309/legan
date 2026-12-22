import type { CSSProperties } from 'react'

export const PAGE_WIDTH = 1920
export const PAGE_HEIGHT = 1080

export type Box = { x: number; y: number; width: number; height: number }

export type TextPlace = Box & {
  align: 'start' | 'center' | 'end'
  text: Box
  look: { fontFamily: string; fontSize: string; fontWeight: string; fontStyle: string; letterSpacing: string; color: string; lineHeight: string; textAlign: 'left' | 'center' | 'right' | 'justify' }
}

export const pageIn = (canvas: Element | null | undefined) => canvas?.querySelector('.ps')?.shadowRoot?.querySelector<HTMLElement>('.page') ?? null

const nodeIn = (page: Element, node: string) => page.querySelector<HTMLElement>(`[data-node="${CSS.escape(node)}"]`)

export const linesOf = (page: Element, node: string) => {
  const layer = nodeIn(page, node)
  return layer ? [...layer.querySelectorAll<HTMLElement>('[data-line]')].filter(line => line.closest('[data-node]') === layer) : []
}

function boxIn(page: Element, el: Element): Box {
  const whole = page.getBoundingClientRect()
  const part = el.getBoundingClientRect()
  const scale = whole.width / PAGE_WIDTH
  return { x: (part.left - whole.left) / scale, y: (part.top - whole.top) / scale, width: part.width / scale, height: part.height / scale }
}

export function boxOf(page: Element, node: string): Box | null {
  const layer = nodeIn(page, node)
  return layer && boxIn(page, layer)
}

function alignOf(above: number, below: number): TextPlace['align'] {
  if (above < 2) return 'start'
  if (Math.abs(above - below) < 2) return 'center'
  return Math.abs(below) < 2 ? 'end' : 'start'
}

export function textPlace(page: Element, node: string): TextPlace | null {
  const box = boxOf(page, node)
  const lines = linesOf(page, node)
  if (!box) return null
  const boxes = lines.map(line => boxIn(page, line))
  const x = Math.min(...boxes.map(b => b.x))
  const y = Math.min(...boxes.map(b => b.y))
  const text = boxes.length
    ? { x, y, width: Math.max(...boxes.map(b => b.x + b.width)) - x, height: Math.max(...boxes.map(b => b.y + b.height)) - y }
    : { ...box }
  const line = lines[0] ?? nodeIn(page, node)!.parentElement?.querySelector<HTMLElement>('[data-line]') ?? nodeIn(page, node)!
  const run = [...line.querySelectorAll('span')].sort((a, b) => b.textContent.length - a.textContent.length)[0] ?? line
  const { fontFamily, fontSize, fontWeight, fontStyle, letterSpacing, color } = getComputedStyle(run)
  const { lineHeight, textAlign } = getComputedStyle(line)
  const above = text.y - box.y
  return { ...box, align: alignOf(above, box.y + box.height - text.y - text.height), text, look: { fontFamily, fontSize, fontWeight, fontStyle, letterSpacing, color, lineHeight, textAlign: textAlign as TextPlace['look']['textAlign'] } }
}

export const percent = ({ x, y, width, height }: Box): CSSProperties & { '--se-at': string } => ({
  '--se-at': `${x / PAGE_WIDTH * 100}cqw`,
  left: `${x / PAGE_WIDTH * 100}%`, top: `${y / PAGE_HEIGHT * 100}%`, width: `${width / PAGE_WIDTH * 100}%`, height: `${height / PAGE_HEIGHT * 100}%`,
})
