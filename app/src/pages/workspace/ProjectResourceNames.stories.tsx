import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor } from 'storybook/test'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { update } from '../../lib/store.ts'

const meta = {
  title: 'Pages/Project resource names',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const SAMPLES = ['q1-targets.csv', 'sales-pipeline.csv', 'customer-list.csv']
const LONG = 'Quarterly revenue targets by region, channel and partner, final.xlsx'
const file = (id: string, name: string, size: number) => ({ id, name, kind: 'xlsx', size, addedAt: '2026-12-16', addedBy: 'me', usedByLegan: true, text: 'ok' })
const addResourceFiles = () => update(s => ({
  projects: s.projects.map(p => p.id !== 'q1-launch' ? p : { ...p, files: [
    file('f-targets', SAMPLES[0]!, 2048),
    file('f-sales', SAMPLES[1]!, 222),
    file('f-customers', SAMPLES[2]!, 325),
    file('f-long', LONG, 96000),
  ] }),
}))

export const ProjectResourceNames: Story = { ...page('/project/q1-launch', { setup: addResourceFiles }), name: 'Project resource names' }

const BASE = 'pages--project-resource-names'
const box = (el: Element): DOMRect => el.getBoundingClientRect()
const rowOf = (doc: Document, name: string): Element | undefined => [...doc.querySelectorAll('.ws-resdocs .file-row')].find(row => row.querySelector('.reslink-title')?.textContent === name)
const textWidth = (el: Element, end?: number): number => {
  const range = el.ownerDocument.createRange()
  range.setStart(el.firstChild!, 0)
  range.setEnd(el.firstChild!, end ?? (el.firstChild as Text).length)
  return range.getBoundingClientRect().width
}
const ellipsisWidth = (el: Element): number => {
  const probe = el.ownerDocument.createElement('canvas').getContext('2d')!
  probe.font = el.ownerDocument.defaultView!.getComputedStyle(el).font
  return probe.measureText('…').width
}
const whole = (title: Element): boolean => textWidth(title) <= title.clientWidth + 0.5
const shows = (title: Element, count: number): boolean => whole(title) || textWidth(title, count) + ellipsisWidth(title) <= title.clientWidth + 0.5

const LINE = 360
const middle = (el: Element): number => { const r = box(el); return (r.top + r.bottom) / 2 }

const columnsOf = (rows: Element[]): Element[][] => {
  const columns = new Map<number, Element[]>()
  for (const row of rows) {
    const x = Math.round(box(row).left)
    columns.set(x, [...(columns.get(x) || []), row])
  }
  return [...columns.values()].map(column => column.sort((a, b) => box(a).top - box(b).top))
}

const namesAt = (width: number, stacked: boolean): Story => ({
  ...inFrame(BASE, width, 'Project resource names at ' + width + 'px'),
  name: 'Project resource names at ' + width + 'px show at least 12 letters, with the note ' + (stacked ? 'under' : 'beside') + ' the name',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, BASE, (found: Document) => !!found.querySelector('.ws-resdocs .file-row'))
    await waitFor(() => expect(SAMPLES.concat(LONG).every(name => rowOf(doc, name)), 'every sample file has a row').toBe(true))
    const list = doc.querySelector('.ws-resdocs')!
    const body = doc.querySelector('.panel-body')!
    await expect(body.scrollWidth - body.clientWidth, 'the panel does not scroll sideways').toBe(0)
    const files = SAMPLES.concat(LONG).map(name => rowOf(doc, name)!)
    for (const [i, row] of files.entries()) {
      const name = SAMPLES.concat(LONG)[i]!
      const title = row.querySelector('.reslink-title')!
      const sub = row.querySelector('.reslink-sub')!
      const main = row.querySelector('.reslink-main')!
      await expect(box(row).width < LINE, name + ': its row is ' + box(row).width.toFixed(1) + 'px in a ' + box(list).width.toFixed(1) + 'px list').toBe(stacked)
      await expect(box(row).right, name + ' ends inside the list').toBeLessThanOrEqual(box(list).right + 0.5)
      await expect(main.scrollWidth, name + ' does not overflow its row').toBeLessThanOrEqual(main.clientWidth)
      await expect(sub.scrollWidth, name + ': its note is whole').toBeLessThanOrEqual(sub.clientWidth)
      if (SAMPLES.includes(name)) await expect(shows(title, 12), name + ' shows whole or keeps at least 12 letters, it has ' + Math.round(title.clientWidth) + 'px for ' + Math.round(textWidth(title)) + 'px').toBe(true)
      if (stacked) await expect(box(sub).top, name + ': its note sits under the name').toBeGreaterThanOrEqual(box(title).bottom - 1)
      else await expect(box(sub).top, name + ': its note sits beside the name').toBeLessThan(box(title).bottom - 1)
    }
    if (!stacked) return
    const docs = [...list.querySelectorAll('.reslink:not(.file-row)')]
    const titleOf = (row: Element): Element => row.querySelector('.reslink-title')!
    const lowest = (row: Element): Element => row.classList.contains('file-row') ? row.querySelector('.reslink-sub')! : titleOf(row)
    const inside = files.map(row => box(row.querySelector('.reslink-sub')!).top - box(titleOf(row)).bottom)
    const fileSteps: number[] = []
    const docSteps: number[] = []
    for (const column of columnsOf(docs.concat(files))) {
      column.slice(1).forEach((row, i) => {
        if (!row.classList.contains('file-row')) return
        const above = column[i]!
        const step = box(titleOf(row)).top - box(lowest(above)).bottom
        if (above.classList.contains('file-row')) fileSteps.push(step)
        else docSteps.push(step)
      })
      const xs = column.map(row => box(row.querySelector('.reslink-remove')!).left)
      await expect(Math.max(...xs) - Math.min(...xs), 'every × in a column shares one x: ' + xs.map(v => v.toFixed(1)).join('/')).toBeLessThanOrEqual(1)
    }
    await expect(Math.min(...fileSteps) >= 2 * Math.max(...inside), 'a note sits ' + inside.map(v => v.toFixed(1)).join('/') + 'px under its name and ' + fileSteps.map(v => v.toFixed(1)).join('/') + 'px over the next name').toBe(true)
    for (const step of docSteps) await expect(Math.abs(step - fileSteps[0]!), 'a document row steps ' + step.toFixed(1) + 'px to the first file, two files step ' + fileSteps[0]!.toFixed(1) + 'px').toBeLessThanOrEqual(1)
    for (const [i, row] of files.entries()) {
      const remove = row.querySelector('.reslink-remove')!
      const firstLine = box(titleOf(row)).top + parseFloat(doc.defaultView!.getComputedStyle(titleOf(row)).lineHeight) / 2
      await expect(Math.abs(middle(remove) - firstLine), SAMPLES.concat(LONG)[i] + ': its × sits on the name\'s first line, ' + (middle(remove) - firstLine).toFixed(1) + 'px off').toBeLessThanOrEqual(1)
    }
  },
})

export const ProjectResourceNamesAt320 = namesAt(320, true)
export const ProjectResourceNamesAt390 = namesAt(390, true)
export const ProjectResourceNamesAt430 = namesAt(430, true)
export const ProjectResourceNamesAt768 = namesAt(768, true)
export const ProjectResourceNamesAt800 = namesAt(800, true)
export const ProjectResourceNamesAt1440 = namesAt(1440, false)
