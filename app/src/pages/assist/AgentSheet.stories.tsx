import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor } from 'storybook/test'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'

export default {
  title: 'Pages/Agent sheet',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj
type Frame = { left: number; right: number; top: number; opacity: number; scale: number }

export const AgentSheetIssue: Story = { ...page('/issue/MKT-84'), name: 'Agent sheet over an issue, phone base' }
export const AgentSheetDocument: Story = { ...page('/document/brand-voice'), name: 'Agent sheet over a document, phone base' }

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]'

const probes = (w: number, h: number): [number, number][] => {
  const xs = [1, Math.round(w / 2), w - 2]
  const ys = [1, Math.round(h / 2), h - 2]
  return xs.flatMap(x => ys.map((y): [number, number] => [x, y]))
}

const sheetRules = (doc: Document, win: Window, el: Element): string[] => [...doc.styleSheets].flatMap(sheet => {
  try { return [...sheet.cssRules] } catch { return [] }
}).flatMap((rule: CSSRule & Partial<CSSConditionRule>): CSSRule[] => rule.cssRules && rule.conditionText ? (win.matchMedia(rule.conditionText).matches ? [...rule.cssRules] : []) : [rule])
  .filter((rule: CSSRule & Partial<CSSStyleRule>) => rule.selectorText && el.matches(rule.selectorText))
  .map(rule => rule.cssText)

const expectSafeArea = (doc: Document, win: Window, el: Element, sides: string[]) => {
  const rules = sheetRules(doc, win, el).join(' ')
  for (const side of sides) expect(rules, el.className + ' pads by the ' + side + ' safe area').toContain('env(safe-area-inset-' + side + ')')
}

const sheetBase = (base: string) => 'pages--agent-sheet-' + base

const atWidth = (base: string, what: string, width: number): Story => ({
  ...inFrame(sheetBase(base), width, 'Agent over ' + what + ' at ' + width + 'px'),
  name: 'Agent at ' + width + 'px covers the ' + what + ' edge to edge, the ' + what + ' behind is inert, and Escape hands focus back',
  play: async ({ canvasElement }) => {
    const { frame, doc, win } = await frameReady(canvasElement, sheetBase(base), (found: Document) => !!found.querySelector('.app main.panel'))
    const app = doc.querySelector<HTMLElement>('.app')!
    const button = await waitFor(() => {
      const found = [...doc.querySelectorAll<HTMLButtonElement>('button[aria-label="Agent"]')].find(b => b.checkVisibility())
      expect(found, 'the Agent button shows').toBeTruthy()
      return found!
    }, { timeout: 5000 })
    const open = async () => {
      button.click()
      const found = await waitFor(() => {
        const el = doc.getElementById('legan-agent')
        expect(el).toBeTruthy()
        expect(el!.closest('.ap-motion')).not.toHaveAttribute('data-leaving')
        return el!
      }, { timeout: 3000 })
      await waitFor(() => expect(getComputedStyle(found.closest('.ap-motion')!).opacity).toBe('1'), { timeout: 3000 })
      return found
    }
    const gone = () => waitFor(() => expect(doc.getElementById('legan-agent')).toBeNull(), { timeout: 3000 })
    let sheet = await open()
    const w = win.innerWidth
    const h = win.innerHeight
    await waitFor(() => {
      const box = sheet.getBoundingClientRect()
      expect({ left: Math.round(box.left), top: Math.round(box.top), right: Math.round(box.right), bottom: Math.round(box.bottom) }).toEqual({ left: 0, top: 0, right: w, bottom: h })
    })
    for (const [x, y] of probes(w, h)) {
      const hit = doc.elementFromPoint(x, y)
      expect(sheet.contains(hit), 'the sheet is on top at ' + x + ',' + y).toBe(true)
    }
    expect(app, 'the page behind is inert').toHaveAttribute('inert')
    const behind = [...app.querySelectorAll<HTMLElement>(FOCUSABLE)]
    expect(behind.length).toBeGreaterThan(0)
    for (const el of behind) {
      el.focus()
      expect(doc.activeElement, 'focus stays off ' + (el.getAttribute('aria-label') || el.textContent.trim().slice(0, 30))).not.toBe(el)
    }
    await waitFor(() => expect(sheet.contains(doc.activeElement)).toBe(true))
    expectSafeArea(doc, win, sheet.querySelector('.ap-head')!, ['top', 'left', 'right'])
    expectSafeArea(doc, win, sheet.querySelector('.ap-foot')!, ['bottom', 'left', 'right'])
    expect(getComputedStyle(sheet.querySelector('.ap-foot')!).paddingBottom).toBe('16px')

    doc.activeElement!.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await gone()
    expect(app, 'the page is live after Escape').not.toHaveAttribute('inert')
    await waitFor(() => expect(doc.activeElement, 'focus is back on the Agent button').toBe(button))

    sheet = await open()
    expect(app).toHaveAttribute('inert')
    frame.style.width = '640px'
    await waitFor(() => {
      expect(app, 'the page is live once the window is wider than 480').not.toHaveAttribute('inert')
      expect(Math.round(sheet.getBoundingClientRect().width)).toBeLessThan(win.innerWidth)
    }, { timeout: 3000 })
    expect(doc.getElementById('legan-agent')).toBe(sheet)
    frame.style.width = width + 'px'
    await waitFor(() => expect(app, 'inert again once narrow').toHaveAttribute('inert'), { timeout: 3000 })

    sheet.querySelector<HTMLElement>('[aria-label="Open in Work"]')!.click()
    await gone()
    await waitFor(() => expect(doc.querySelector('.app'), 'the page is live after the sheet leaves for Work').not.toHaveAttribute('inert'))
  },
})

export const AgentSheetIssueAt390 = atWidth('issue', 'issue', 390)
export const AgentSheetIssueAt320 = atWidth('issue', 'issue', 320)
export const AgentSheetDocumentAt390 = atWidth('document', 'document', 390)
export const AgentSheetDocumentAt320 = atWidth('document', 'document', 320)

const frames = (win: Window, read: () => Frame | null, ms: number) => new Promise<(Frame | null)[]>(resolve => {
  const seen: (Frame | null)[] = []
  const start = win.performance.now()
  const step = () => {
    seen.push(read())
    if (win.performance.now() - start < ms) win.requestAnimationFrame(step)
    else resolve(seen)
  }
  step()
})

const scaleOf = (transform: string): number => {
  if (!transform || transform === 'none') return 1
  const parts = transform.match(/matrix\(([^)]+)\)/)?.[1]!.split(',').map(Number)
  return parts ? parts[0]! : 1
}

const slidesAt = (width: number): Story => ({
  ...inFrame(sheetBase('issue'), width, 'Agent sheet entrance at ' + width + 'px'),
  name: 'Agent at ' + width + 'px slides up from the bottom and back down, edge to edge in every frame',
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, sheetBase('issue'), (found: Document) => !!found.querySelector('.app main.panel'))
    const reduce = win.matchMedia('(prefers-reduced-motion: reduce)').matches
    const button = await waitFor(() => {
      const found = [...doc.querySelectorAll<HTMLButtonElement>('button[aria-label="Agent"]')].find(b => b.checkVisibility())
      expect(found, 'the Agent button shows').toBeTruthy()
      return found!
    }, { timeout: 5000 })
    const w = win.innerWidth
    const h = win.innerHeight
    const read = () => {
      const sheet = doc.getElementById('legan-agent')
      if (!sheet) return null
      const box = sheet.getBoundingClientRect()
      const style = win.getComputedStyle(sheet.closest('.ap-motion')!)
      return { left: Math.round(box.left), right: Math.round(box.right), top: Math.round(box.top), opacity: Number(style.opacity), scale: scaleOf(style.transform) }
    }
    const expectEdges = (seen: Frame[], phase: string) => {
      expect(seen.length, phase + ' frames').toBeGreaterThan(3)
      seen.forEach((f, i) => {
        expect({ left: f.left, right: f.right }, phase + ' frame ' + i).toEqual({ left: 0, right: w })
        expect(f.scale, phase + ' frame ' + i + ' has no scale').toBe(1)
      })
    }
    button.click()
    const opening = (await frames(win, read, 450)).filter((f): f is Frame => !!f)
    expectEdges(opening, 'entrance')
    expect(opening.at(-1)).toMatchObject({ top: 0, opacity: 1 })
    if (reduce) {
      opening.forEach(f => expect(f.top).toBe(0))
      expect(opening[0]!.opacity).toBeLessThan(1)
    } else {
      opening.forEach(f => expect(f.opacity).toBe(1))
      expect(opening[0]!.top, 'it starts low').toBeGreaterThan(h / 2)
      opening.slice(1).forEach((f, i) => expect(f.top).toBeLessThanOrEqual(opening[i]!.top))
    }
    doc.getElementById('legan-agent')!.querySelector<HTMLElement>('[aria-label="Close agent"]')!.click()
    const closing = (await frames(win, read, 300)).filter((f): f is Frame => !!f)
    expectEdges(closing, 'exit')
    if (reduce) closing.forEach(f => expect(f.top).toBe(0))
    else {
      closing.forEach(f => expect(f.opacity).toBe(1))
      closing.slice(1).forEach((f, i) => expect(f.top).toBeGreaterThanOrEqual(closing[i]!.top))
      expect(closing.at(-1)!.top, 'it leaves downward').toBeGreaterThan(h / 4)
    }
    await waitFor(() => expect(doc.getElementById('legan-agent')).toBeNull())
  },
})

export const AgentSheetSlidesUpAt390 = slidesAt(390)
export const AgentSheetSlidesUpAt320 = slidesAt(320)
