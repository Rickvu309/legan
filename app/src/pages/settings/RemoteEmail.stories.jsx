import { expect, userEvent, within } from 'storybook/test'
import { pageParameters } from '../StoryPage.jsx'
import { atClock } from '../../design-system/testing/clock.js'
import { reset } from '../../lib/store.js'
import { standInChannels } from '../../lib/remote/testing/channels.js'
import { RemoteEmail } from './remoteChannelPages.jsx'
import './icons.js'
import './settings.css'

export default {
  title: 'Pages/Settings remote email',
  id: 'pages-remote-email',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

const STRANGER = 'mara@northwind-legal.example'
const HELD_NOW = '2026-12-18T18:00:00+07:00'

const HELD = [
  { id: 'held_1', from: { address: STRANGER, name: 'Mara Quill' }, subject: 'Quote for the spring move', at: '2026-12-18T09:40:00.000Z', reason: 'unknown_sender' },
  { id: 'held_2', from: { address: 'ines@birchfield.example', name: 'Ines Varga' }, subject: null, at: '2026-12-18T08:15:00.000Z', reason: 'dmarc' },
  { id: 'held_3', from: null, subject: 'Meeting recap', at: '2026-12-17T16:05:00.000Z', reason: 'malformed' },
  { id: 'held_4', from: { address: 'scans@copyhouse.example', name: null }, subject: 'Signed lease, all pages', at: '2026-12-17T11:30:00.000Z', reason: 'too_large' },
  { id: 'held_5', from: { address: 'billing@paylane.example', name: 'Paylane Billing' }, subject: 'Your invoice is ready', at: '2026-12-16T14:20:00.000Z', reason: 'dmarc' },
  { id: 'held_6', from: { address: 'relay@oddmail.example', name: null }, subject: 'Fwd: notes', at: '2026-12-15T10:00:00.000Z', reason: 'malformed' },
]

function stubChannels() {
  reset()
  return standInChannels({ address: 'requests@in.example.test', senders: [{ address: 'ops@harbor-studio.example', status: 'allowed' }], held: HELD })
}

export const HeldMail = {
  name: 'Held mail, one row per reason',
  beforeEach: [atClock(HELD_NOW), stubChannels],
  render: () => <div className="s-panel" style={{ height: '100dvh', overflow: 'auto' }}><RemoteEmail /></div>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const section = await c.findByRole('region', { name: 'Held mail' })
    await within(section).findByText('Quote for the spring move')
    const rows = [...section.querySelectorAll('.setlist-label')]
    await expect(rows.map(r => r.textContent)).toEqual(['Quote for the spring move', 'No subject', 'Meeting recap', 'Signed lease, all pages', 'Your invoice is ready', 'Fwd: notes'])
    await expect(within(section).getByText(/Unknown sender/)).toBeVisible()
    const ink = el => getComputedStyle(el).color
    await expect(ink(within(section).getByText('No subject'))).not.toBe(ink(within(section).getByText('Quote for the spring move')))
    for (const word of ['unknown_sender', 'dmarc', 'too_large', 'malformed']) await expect(section.textContent).not.toContain(word)
    const allow = within(section).getAllByRole('button', { name: 'Allow this sender' })
    await expect(allow).toHaveLength(1)
    const row = allow[0].closest('.setlist-row')
    await expect(row).toHaveTextContent('Quote for the spring move')
    await userEvent.click(allow[0])
    await expect(await within(row).findByText('Waiting for confirmation')).toBeVisible()
    await expect(within(section).queryByRole('button', { name: 'Allow this sender' })).toBeNull()
    await expect(section.querySelectorAll('.setlist-label')).toHaveLength(6)
  },
}
