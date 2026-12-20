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

const namesAt = (width, stacked) => ({
  ...inFrame(BASE, width, 'Project resource names at ' + width + 'px'),
  name: 'Project resource names at ' + width + 'px show at least 12 letters, with the note ' + (stacked == null ? 'under the name below a 312px list' : stacked ? 'under the name' : 'beside the name'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, BASE, found => !!found.querySelector('.ws-resdocs .file-row'))
    await waitFor(() => expect(SAMPLES.concat(LONG).every(name => rowOf(doc, name)), 'every sample file has a row').toBe(true))
    const list = doc.querySelector('.ws-resdocs')
    const body = doc.querySelector('.panel-body')
    const under = stacked ?? box(list).width < 312
    if (stacked != null) await expect(box(list).width < 312, 'the list is ' + Math.round(box(list).width) + 'px').toBe(stacked)
    await expect(body.scrollWidth - body.clientWidth, 'the panel does not scroll sideways').toBe(0)
    for (const name of SAMPLES.concat(LONG)) {
      const row = rowOf(doc, name)
      const title = row.querySelector('.reslink-title')
      const sub = row.querySelector('.reslink-sub')
      const main = row.querySelector('.reslink-main')
      await expect(box(row).right, name + ' ends inside the list').toBeLessThanOrEqual(box(list).right + 0.5)
      await expect(main.scrollWidth, name + ' does not overflow its row').toBeLessThanOrEqual(main.clientWidth)
      await expect(sub.scrollWidth, name + ': its note is whole').toBeLessThanOrEqual(sub.clientWidth)
      if (SAMPLES.includes(name)) await expect(shows(title, 12), name + ' shows whole or keeps at least 12 letters, it has ' + Math.round(title.clientWidth) + 'px for ' + Math.round(textWidth(title)) + 'px').toBe(true)
      if (under) await expect(box(sub).top, name + ': its note sits under the name').toBeGreaterThanOrEqual(box(title).bottom - 1)
      else await expect(box(sub).top, name + ': its note sits beside the name').toBeLessThan(box(title).bottom - 1)
    }
  },
})

export const ProjectResourceNamesAt320 = namesAt(320, true)
export const ProjectResourceNamesAt390 = namesAt(390, null)
export const ProjectResourceNamesAt1440 = namesAt(1440, false)
