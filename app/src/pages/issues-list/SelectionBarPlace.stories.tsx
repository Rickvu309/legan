import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor, within } from 'storybook/test'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { getState } from '../../lib/store.ts'
import { receiveMessage } from './triageActions.ts'
import { settled } from '../../design-system/testing/motion.ts'

const meta = {
  title: 'Pages/Selection bar place',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const SelectionBarPlaceIssues: Story = { ...page('/team/mkt/issues'), name: 'Selection bar base, a team issue list' }
const twoRequests = () => {
  const s = getState()
  const me = s.people.find(p => p.id === s.session.me)
  receiveMessage({ id: 'msg-bar-email', channel: 'email', from: s.channels.email.allowedSenders[0]!, fromName: me?.name as string, attachments: [], receivedAt: new Date().toISOString(), subject: 'Draft a welcome note', text: 'Draft a short welcome note for a new client.' })
  receiveMessage({ id: 'msg-bar-telegram', channel: 'telegram', from: '@' + s.channels.telegram.username, fromName: me?.name as string, attachments: [], receivedAt: new Date().toISOString(), text: '/new List three reasons to hand work to Legan' })
}
export const SelectionBarPlaceTriage: Story = { ...page('/team/cl/triage', { setup: twoRequests }), name: 'Selection bar base, team triage' }
export const SelectionBarPlaceDocuments: Story = { ...page('/documents'), name: 'Selection bar base, documents' }

async function pickTwo(doc: Document) {
  const win = doc.defaultView!
  const boxes = within(doc.body).queryAllByRole('checkbox', { name: /^Select / })
  if (boxes.length >= 2) {
    boxes[0]!.click()
    boxes[1]!.click()
    return
  }
  const rows = [...doc.querySelectorAll('.tri-row')].slice(0, 2)
  for (const row of rows) row.dispatchEvent(new win.MouseEvent('click', { bubbles: true, ctrlKey: true }))
}

const placeAt = (id: string, width: number, what: string): Story => ({
  ...inFrame(id, width, 'Selection bar at ' + width + 'px'),
  name: 'Selection bar on ' + what + ' in a ' + width + 'px window sits centred at the bottom of its list or the window',
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, id, (found: Document) => found.querySelector('.app .panel .tri-row, .app .panel input[type=checkbox], .app .panel [role=checkbox]'))
    await pickTwo(doc)
    const bar = await waitFor(() => { const found = doc.querySelector<HTMLElement>('.selbar'); expect(found, 'the selection bar shows').toBeTruthy(); return found! }, { timeout: 4000 })
    await settled(bar)
    const r = bar.getBoundingClientRect()
    const holder = bar.offsetParent ? bar.offsetParent.getBoundingClientRect() : { left: 0, right: win.innerWidth, bottom: win.innerHeight }
    const gap = parseFloat(win.getComputedStyle(bar).bottom)
    await expect({ centre: Math.round((r.left + r.right) / 2), bottom: Math.round(r.bottom) }, 'the bar is centred over ' + (bar.offsetParent ? 'its list' : 'the window') + ' and ' + gap + 'px above its bottom').toEqual({ centre: Math.round((holder.left + holder.right) / 2), bottom: Math.round(holder.bottom - gap) })
  },
})

export const SelectionBarPlaceIssuesAt1440: Story = placeAt('pages--selection-bar-place-issues', 1440, 'a team issue list')
export const SelectionBarPlaceIssuesAt390: Story = placeAt('pages--selection-bar-place-issues', 390, 'a team issue list')
export const SelectionBarPlaceTriageAt1440: Story = placeAt('pages--selection-bar-place-triage', 1440, 'team triage')
export const SelectionBarPlaceTriageAt390: Story = placeAt('pages--selection-bar-place-triage', 390, 'team triage')
export const SelectionBarPlaceDocumentsAt1440: Story = placeAt('pages--selection-bar-place-documents', 1440, 'documents')
export const SelectionBarPlaceDocumentsAt390: Story = placeAt('pages--selection-bar-place-documents', 390, 'documents')
