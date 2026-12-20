import { expect, waitFor } from 'storybook/test'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.jsx'
import { update } from '../../lib/store.js'

export default {
  title: 'Pages/Project resource names',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

const SAMPLES = ['q1-targets.csv', 'sales-pipeline.csv', 'customer-list.csv']
const LONG = 'Quarterly revenue targets by region, channel and partner, final.xlsx'
const file = (id, name, size) => ({ id, name, kind: 'xlsx', size, addedAt: '2026-12-16', addedBy: 'me', usedByLegan: true, text: 'ok' })
const addResourceFiles = () => update(s => ({
  projects: s.projects.map(p => p.id !== 'q1-launch' ? p : { ...p, files: [
    file('f-targets', SAMPLES[0], 2048),
    file('f-sales', SAMPLES[1], 222),
    file('f-customers', SAMPLES[2], 325),
    file('f-long', LONG, 96000),
  ] }),
}))

export const ProjectResourceNames = { ...page('/project/q1-launch', { setup: addResourceFiles }), name: 'Project resource names' }

const BASE = 'pages--project-resource-names'
const box = el => el.getBoundingClientRect()
const rowOf = (doc, name) => [...doc.querySelectorAll('.ws-resdocs .file-row')].find(row => row.querySelector('.reslink-title')?.textContent === name)
const textWidth = (el, end) => {
  const range = el.ownerDocument.createRange()
  range.setStart(el.firstChild, 0)
  range.setEnd(el.firstChild, end ?? el.firstChild.length)
  return range.getBoundingClientRect().width
}
const ellipsisWidth = el => {
  const probe = el.ownerDocument.createElement('canvas').getContext('2d')
  probe.font = el.ownerDocument.defaultView.getComputedStyle(el).font
  return probe.measureText('…').width
}
const whole = title => textWidth(title) <= title.clientWidth + 0.5
const shows = (title, count) => whole(title) || textWidth(title, count) + ellipsisWidth(title) <= title.clientWidth + 0.5

const LINE = 360
const middle = el => { const r = box(el); return (r.top + r.bottom) / 2 }

const namesAt = (width, stacked) => ({
  ...inFrame(BASE, width, 'Project resource names at ' + width + 'px'),
  name: 'Project resource names at ' + width + 'px show at least 12 letters, with the note ' + (stacked ? 'under' : 'beside') + ' the name',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, BASE, found => !!found.querySelector('.ws-resdocs .file-row'))
    await waitFor(() => expect(SAMPLES.concat(LONG).every(name => rowOf(doc, name)), 'every sample file has a row').toBe(true))
    const list = doc.querySelector('.ws-resdocs')
    const body = doc.querySelector('.panel-body')
    const listWidth = box(list).width
    await expect(listWidth < LINE, 'the list is ' + listWidth.toFixed(1) + 'px with a ' + (body.offsetWidth - body.clientWidth) + 'px scrollbar').toBe(stacked)
    await expect(body.scrollWidth - body.clientWidth, 'the panel does not scroll sideways').toBe(0)
    const files = SAMPLES.concat(LONG).map(name => rowOf(doc, name))
    for (const [i, row] of files.entries()) {
      const name = SAMPLES.concat(LONG)[i]
      const title = row.querySelector('.reslink-title')
      const sub = row.querySelector('.reslink-sub')
      const main = row.querySelector('.reslink-main')
      await expect(box(row).right, name + ' ends inside the list').toBeLessThanOrEqual(box(list).right + 0.5)
      await expect(main.scrollWidth, name + ' does not overflow its row').toBeLessThanOrEqual(main.clientWidth)
      await expect(sub.scrollWidth, name + ': its note is whole').toBeLessThanOrEqual(sub.clientWidth)
      if (SAMPLES.includes(name)) await expect(shows(title, 12), name + ' shows whole or keeps at least 12 letters, it has ' + Math.round(title.clientWidth) + 'px for ' + Math.round(textWidth(title)) + 'px').toBe(true)
      if (stacked) await expect(box(sub).top, name + ': its note sits under the name').toBeGreaterThanOrEqual(box(title).bottom - 1)
      else await expect(box(sub).top, name + ': its note sits beside the name').toBeLessThan(box(title).bottom - 1)
    }
    if (!stacked) return
    const inside = files.map(row => box(row.querySelector('.reslink-sub')).top - box(row.querySelector('.reslink-title')).bottom)
    const between = files.slice(1).map((row, i) => box(row.querySelector('.reslink-title')).top - box(files[i].querySelector('.reslink-sub')).bottom)
    await expect(Math.min(...between) >= 2 * Math.max(...inside), 'a note sits ' + inside.map(v => v.toFixed(1)).join('/') + 'px under its name and ' + between.map(v => v.toFixed(1)).join('/') + 'px over the next name').toBe(true)
    const docs = [...list.querySelectorAll('.reslink:not(.file-row)')]
    const lastDoc = docs.at(-1).querySelector('.reslink-title')
    const fromDoc = box(files[0].querySelector('.reslink-title')).top - box(lastDoc).bottom
    await expect(Math.abs(fromDoc - between[0]), 'a document row steps ' + fromDoc.toFixed(1) + 'px to the first file, two files step ' + between[0].toFixed(1) + 'px').toBeLessThanOrEqual(1)
    for (const [i, row] of files.entries()) {
      const remove = row.querySelector('.reslink-remove')
      await expect(Math.abs(middle(remove) - middle(row.querySelector('.reslink-title'))), SAMPLES.concat(LONG)[i] + ': its × sits on the name line, ' + (middle(remove) - middle(row.querySelector('.reslink-title'))).toFixed(1) + 'px off').toBeLessThanOrEqual(1)
    }
    const xs = docs.concat(files).map(row => box(row.querySelector('.reslink-remove')).left)
    await expect(Math.max(...xs) - Math.min(...xs), 'every × shares one x: ' + xs.map(v => v.toFixed(1)).join('/')).toBeLessThanOrEqual(1)
  },
})

export const ProjectResourceNamesAt320 = namesAt(320, true)
export const ProjectResourceNamesAt390 = namesAt(390, true)
export const ProjectResourceNamesAt430 = namesAt(430, true)
export const ProjectResourceNamesAt768 = namesAt(768, false)
export const ProjectResourceNamesAt1440 = namesAt(1440, false)
