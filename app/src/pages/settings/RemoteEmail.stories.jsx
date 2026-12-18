import { expect, userEvent, within } from 'storybook/test'
import '../../areas.js'
import { reset } from '../../lib/store.js'
import { RemoteEmail } from './remoteChannelPages.jsx'
import './icons.js'
import './settings.css'

export default {
  title: 'Pages/Settings remote email',
  id: 'pages-remote-email',
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen', controls: { disable: true }, actions: { disable: true } },
}

const STRANGER = 'mara@northwind-legal.example'

const HELD = [
  { id: 'held_1', from: { address: STRANGER, name: 'Mara Quill' }, subject: 'Quote for the spring move', at: '2026-12-18T09:40:00.000Z', reason: 'unknown_sender' },
  { id: 'held_2', from: { address: 'billing@paylane.example', name: 'Paylane Billing' }, subject: 'Your invoice is ready', at: '2026-12-18T08:15:00.000Z', reason: 'dmarc' },
  { id: 'held_3', from: { address: 'scans@copyhouse.example', name: null }, subject: 'Signed lease, all pages', at: '2026-12-17T16:05:00.000Z', reason: 'too_large' },
  { id: 'held_4', from: { address: 'relay@oddmail.example', name: null }, subject: 'Fwd: notes', at: '2026-12-17T11:30:00.000Z', reason: 'malformed' },
  { id: 'held_5', from: { address: 'ines@birchfield.example', name: 'Ines Varga' }, subject: null, at: '2026-12-16T14:20:00.000Z', reason: 'dmarc' },
  { id: 'held_6', from: null, subject: 'Meeting recap', at: '2026-12-15T10:00:00.000Z', reason: 'malformed' },
]

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function stubChannels() {
  reset()
  const real = globalThis.fetch
  let senders = [{ address: 'ops@harbor-studio.example', status: 'allowed' }]
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(String(url), location.origin).pathname
    if (path === '/api/channels') return json(200, { email: { available: true, address: 'requests@in.example.test', senders }, telegram: { available: false } })
    if (path === '/api/channels/email/held') return json(200, { held: HELD })
    if (path === '/api/channels/email/held/held_1/allow' && init.method === 'POST') {
      const sender = { address: STRANGER, status: 'pending', verifyAddress: 'confirm-7k2q@in.example.test', verifyExpiresAt: '2026-12-19T09:40:00.000Z' }
      senders = [...senders, sender]
      return json(201, { sender })
    }
    return real(url, init)
  }
  return () => { globalThis.fetch = real }
}

export const HeldMail = {
  name: 'Held mail, one row per reason',
  beforeEach: stubChannels,
  render: () => <div className="s-panel" style={{ height: '100vh', overflow: 'auto' }}><RemoteEmail /></div>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const section = await c.findByRole('region', { name: 'Held mail' })
    const rows = await within(section).findAllByText(/./, { selector: '.setlist-label' })
    await expect(rows.map(r => r.textContent)).toEqual(['Quote for the spring move', 'Your invoice is ready', 'Signed lease, all pages', 'Fwd: notes', 'No subject', 'Meeting recap'])
    await expect(within(section).getByText(/Unknown sender/)).toBeVisible()
    for (const word of ['unknown_sender', 'dmarc', 'too_large', 'malformed']) await expect(section.textContent).not.toContain(word)
    const allow = within(section).getAllByRole('button', { name: 'Allow this sender' })
    await expect(allow).toHaveLength(1)
    const row = allow[0].closest('.setlist-row')
    await expect(row).toHaveTextContent('Quote for the spring move')
    await userEvent.click(allow[0])
    await expect(await within(row).findByText('Waiting for confirmation')).toBeVisible()
    await expect(within(section).queryByRole('button', { name: 'Allow this sender' })).toBeNull()
    await expect(within(section).getAllByText(/./, { selector: '.setlist-label' })).toHaveLength(6)
  },
}
