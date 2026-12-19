import { expect, waitFor } from 'storybook/test'
import { page, pageParameters } from '../StoryPage.jsx'

export default {
  title: 'Pages/Agent sheet',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

export const AgentSheetIssue = { ...page('/issue/MKT-84'), name: 'Agent sheet over an issue, phone base' }
export const AgentSheetDocument = { ...page('/document/brand-voice'), name: 'Agent sheet over a document, phone base' }

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]'

const probes = (w, h) => {
  const xs = [1, Math.round(w / 2), w - 2]
  const ys = [1, Math.round(h / 2), h - 2]
  return xs.flatMap(x => ys.map(y => [x, y]))
}

const sheetRules = (doc, win, el) => [...doc.styleSheets].flatMap(sheet => {
  try { return [...sheet.cssRules] } catch { return [] }
}).flatMap(rule => rule.cssRules && rule.conditionText ? (win.matchMedia(rule.conditionText).matches ? [...rule.cssRules] : []) : [rule])
  .filter(rule => rule.selectorText && el.matches(rule.selectorText))
  .map(rule => rule.cssText)

const expectSafeArea = (doc, win, el, sides) => {
  const rules = sheetRules(doc, win, el).join(' ')
  for (const side of sides) expect(rules, el.className + ' pads by the ' + side + ' safe area').toContain('env(safe-area-inset-' + side + ')')
}

const atWidth = (base, what, width) => ({
  render: () => <iframe title={'Agent over ' + what + ' at ' + width + 'px'} src={'iframe.html?id=pages--agent-sheet-' + base + '&viewMode=story'} style={{ display: 'block', width, height: 700, border: 0 }} />,
  name: 'Agent at ' + width + 'px covers the ' + what + ' edge to edge, the ' + what + ' behind is inert, and Escape hands focus back',
  play: async ({ canvasElement }) => {
    const frame = canvasElement.querySelector('iframe')
    const doc = await waitFor(() => {
      const found = frame.contentDocument
      expect(found?.querySelector('.app main.panel')).toBeTruthy()
      return found
    }, { timeout: 8000 })
    const win = frame.contentWindow
    const app = doc.querySelector('.app')
    const button = await waitFor(() => {
      const found = [...doc.querySelectorAll('button[aria-label="Agent"]')].find(b => b.checkVisibility())
      expect(found, 'the Agent button shows').toBeTruthy()
      return found
    }, { timeout: 5000 })
    const open = async () => {
      button.click()
      const found = await waitFor(() => {
        const el = doc.getElementById('legan-agent')
        expect(el).toBeTruthy()
        expect(el.closest('.ap-motion')).not.toHaveAttribute('data-leaving')
        return el
      }, { timeout: 3000 })
      await waitFor(() => expect(getComputedStyle(found.closest('.ap-motion')).opacity).toBe('1'), { timeout: 3000 })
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
    const behind = [...app.querySelectorAll(FOCUSABLE)]
    expect(behind.length).toBeGreaterThan(0)
    for (const el of behind) {
      el.focus()
      expect(doc.activeElement, 'focus stays off ' + (el.getAttribute('aria-label') || el.textContent.trim().slice(0, 30))).not.toBe(el)
    }
    await waitFor(() => expect(sheet.contains(doc.activeElement)).toBe(true))
    expectSafeArea(doc, win, sheet.querySelector('.ap-head'), ['top', 'left', 'right'])
    expectSafeArea(doc, win, sheet.querySelector('.ap-foot'), ['bottom', 'left', 'right'])
    expect(getComputedStyle(sheet.querySelector('.ap-foot')).paddingBottom).toBe('16px')

    doc.activeElement.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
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

    sheet.querySelector('[aria-label="Open in Work"]').click()
    await gone()
    await waitFor(() => expect(doc.querySelector('.app'), 'the page is live after the sheet leaves for Work').not.toHaveAttribute('inert'))
  },
})

export const AgentSheetIssueAt390 = atWidth('issue', 'issue', 390)
export const AgentSheetIssueAt320 = atWidth('issue', 'issue', 320)
export const AgentSheetDocumentAt390 = atWidth('document', 'document', 390)
export const AgentSheetDocumentAt320 = atWidth('document', 'document', 320)

const frames = (win, read, ms) => new Promise(resolve => {
  const seen = []
  const start = win.performance.now()
  const step = () => {
    seen.push(read())
    if (win.performance.now() - start < ms) win.requestAnimationFrame(step)
    else resolve(seen)
  }
  step()
})

const scaleOf = transform => {
  if (!transform || transform === 'none') return 1
  const parts = transform.match(/matrix\(([^)]+)\)/)?.[1].split(',').map(Number)
  return parts ? parts[0] : 1
}

const slidesAt = width => ({
  render: () => <iframe title={'Agent sheet entrance at ' + width + 'px'} src="iframe.html?id=pages--agent-sheet-issue&viewMode=story" style={{ display: 'block', width, height: 700, border: 0 }} />,
  name: 'Agent at ' + width + 'px slides up from the bottom and back down, edge to edge in every frame',
  play: async ({ canvasElement }) => {
    const frame = canvasElement.querySelector('iframe')
    const doc = await waitFor(() => {
      const found = frame.contentDocument
      expect(found?.querySelector('.app main.panel')).toBeTruthy()
      return found
    }, { timeout: 8000 })
    const win = frame.contentWindow
    const reduce = win.matchMedia('(prefers-reduced-motion: reduce)').matches
    const button = await waitFor(() => {
      const found = [...doc.querySelectorAll('button[aria-label="Agent"]')].find(b => b.checkVisibility())
      expect(found, 'the Agent button shows').toBeTruthy()
      return found
    }, { timeout: 5000 })
    const w = win.innerWidth
    const h = win.innerHeight
    const read = () => {
      const sheet = doc.getElementById('legan-agent')
      if (!sheet) return null
      const box = sheet.getBoundingClientRect()
      const style = win.getComputedStyle(sheet.closest('.ap-motion'))
      return { left: Math.round(box.left), right: Math.round(box.right), top: Math.round(box.top), opacity: Number(style.opacity), scale: scaleOf(style.transform) }
    }
    const expectEdges = (seen, phase) => {
      expect(seen.length, phase + ' frames').toBeGreaterThan(3)
      seen.forEach((f, i) => {
        expect({ left: f.left, right: f.right }, phase + ' frame ' + i).toEqual({ left: 0, right: w })
        expect(f.scale, phase + ' frame ' + i + ' has no scale').toBe(1)
      })
    }
    button.click()
    const opening = (await frames(win, read, 450)).filter(Boolean)
    expectEdges(opening, 'entrance')
    expect(opening.at(-1)).toMatchObject({ top: 0, opacity: 1 })
    if (reduce) {
      opening.forEach(f => expect(f.top).toBe(0))
      expect(opening[0].opacity).toBeLessThan(1)
    } else {
      opening.forEach(f => expect(f.opacity).toBe(1))
      expect(opening[0].top, 'it starts low').toBeGreaterThan(h / 2)
      opening.slice(1).forEach((f, i) => expect(f.top).toBeLessThanOrEqual(opening[i].top))
    }
    doc.getElementById('legan-agent').querySelector('[aria-label="Close agent"]').click()
    const closing = (await frames(win, read, 300)).filter(Boolean)
    expectEdges(closing, 'exit')
    if (reduce) closing.forEach(f => expect(f.top).toBe(0))
    else {
      closing.forEach(f => expect(f.opacity).toBe(1))
      closing.slice(1).forEach((f, i) => expect(f.top).toBeGreaterThanOrEqual(closing[i].top))
      expect(closing.at(-1).top, 'it leaves downward').toBeGreaterThan(h / 4)
    }
    await waitFor(() => expect(doc.getElementById('legan-agent')).toBeNull())
  },
})

export const AgentSheetSlidesUpAt390 = slidesAt(390)
export const AgentSheetSlidesUpAt320 = slidesAt(320)
