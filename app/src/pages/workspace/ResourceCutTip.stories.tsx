import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.jsx'
import { update } from '../../lib/store.ts'

const meta = {
  title: 'Pages/Resource cut tip',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const LONG_DOC = 'Q1 launch brief for the regional partners, with the approved budget and the final send plan'
const LONG_FILE = 'Quarterly revenue targets by region, channel and partner, final.xlsx'
const addLongResources = () => update(s => ({
  documents: s.documents.map(d => d.id === 'q1-brief' ? { ...d, title: LONG_DOC } : d),
  projects: s.projects.map(p => p.id !== 'q1-launch' ? p : { ...p, files: [
    { id: 'f-long', name: LONG_FILE, kind: 'xlsx', size: 96000, addedAt: '2026-12-16', addedBy: 'me', usedByLegan: true, text: 'ok' },
  ] }),
}))

export const ResourceCutTipBase: Story = { ...page('/project/q1-launch', { setup: addLongResources }), name: 'Resource cut tip base' }

const BASE = 'pages--resource-cut-tip-base'
const tipAt = (width: number): Story => ({
  ...inFrame(BASE, width, 'Resource cut tip at ' + width + 'px'),
  name: 'A cut document title and a cut file name in Resources at ' + width + 'px name themselves in a tooltip',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, BASE, (found: Document) => !!found.querySelector('.ws-resdocs .file-row'))
    const frame = within(doc.body)
    for (const name of [LONG_DOC, LONG_FILE]) {
      const trigger = await frame.findByRole('button', { name: new RegExp('^' + name.slice(0, 20)) })
      const title = trigger.querySelector('.reslink-title')!
      await expect(title.scrollWidth, name + ' is cut').toBeGreaterThan(title.clientWidth)
      await userEvent.hover(trigger)
      await waitFor(() => expect(frame.getAllByRole('tooltip'), name + ' shows one tooltip').toHaveLength(1), { timeout: 3000 })
      await expect(frame.getByRole('tooltip')).toHaveTextContent(name)
      await userEvent.unhover(trigger)
      await waitFor(() => expect(frame.queryByRole('tooltip')).toBeNull())
    }
    const whole = await frame.findByRole('button', { name: /^Customer list notes/ })
    await userEvent.hover(whole)
    await new Promise(done => setTimeout(done, 900))
    await expect(frame.queryByRole('tooltip'), 'a whole title shows no tooltip').toBeNull()
    await userEvent.unhover(whole)
  },
})

export const ResourceCutTipAt600 = tipAt(600)
export const ResourceCutTipAt1440 = tipAt(1440)
