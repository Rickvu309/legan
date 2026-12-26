import { useEffect, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../lib/store.ts'
import { startRemote } from '../../lib/remote/index.ts'
import { standInSync } from '../../lib/remote/testing/sync.ts'
import { pageParameters } from '../StoryPage.tsx'
import { OverlayHost } from '../../design-system/index.ts'
import { KeptChanges } from './KeptChanges.tsx'
import { DocPage } from './documents/index.ts'
import type { Person } from '../../../../shared/index.ts'

const meta = {
  title: 'Checks/Document owner',
  id: 'checks-document-owner',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const ID = 'kiosk-plan'
let sync: ReturnType<typeof standInSync> | null = null

const stored = () => getState().documents.find(d => d.id === ID)

function Synced() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let live = true
    const stand = standInSync()
    sync = stand
    startRemote({ EventSource: stand.EventSource as unknown as NonNullable<Parameters<typeof startRemote>[0]>['EventSource'], leave: () => {}, replaceAddress: () => {}, indexedDB: null, storage: stand.storage as unknown as Storage }).then(result => {
      if (!live || result.state !== 'signed-in') return
      const me = getState().session.me
      update(s => ({ documents: [{ id: ID, title: 'Kiosk plan', owner: me, pinned: false, body: [{ id: 'plan-1', type: 'p', text: 'Open at seven.' }], updated: 'Jan 15', group: 'week', touched: Date.now() }, ...s.documents] }))
      setReady(true)
    })
    return () => {
      live = false
      stand.restore()
    }
  }, [])
  if (!ready) return null
  return <div className="story-page" style={{ display: 'flex', flex: 1, height: '100dvh' }}><KeptChanges /><DocPage documentId={ID} params={{ id: ID }} query={{}} /></div>
}

const colleague = (id: string, name: string, color: string): Person => ({ id, name, first: name.split(' ')[0]!, initials: name.split(' ').map(part => part[0]).join(''), color, email: `${id}@example.test`, title: '', role: 'Member', teams: [], online: false, lastSeen: '', localTime: '' })

export const ChosenOnTwoPages: Story = {
  render: () => <OverlayHost><Synced /></OverlayHost>,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body)
    await waitFor(() => expect(sync?.record('documents', ID)?.data!['viewed'], 'the opened document reached the stand-in server').toBeTruthy(), { timeout: 5000 })
    update(s => ({ people: [...s.people, colleague('linh', 'Linh Tran', '#5B7F6A'), colleague('bo', 'Bo Larsen', '#7A5BA6')] }))
    const me = getState().session.me
    sync!.firstWrite('owner', () => sync!.write('documents', ID, { owner: 'bo', access: [{ person: 'bo', role: 'Owner' }, { person: me, role: 'Can edit' }] }))
    await userEvent.click(await page.findByRole('button', { name: /^Document metadata/ }))
    await userEvent.click(await page.findByRole('button', { name: /^Owned by:/ }))
    await userEvent.click(await page.findByText('Linh Tran'))
    const notice = await page.findByText('Owner is Bo, not Linh', undefined, { timeout: 5000 })
    await waitFor(() => expect(notice).toBeVisible())
    await waitFor(() => expect(page.getAllByText(/^Owner (is|changed) /), 'one notice').toHaveLength(1))
    await waitFor(() => expect(stored()?.owner, 'the page shows the owner saved first').toBe('bo'))
    await expect(stored()?.access).toEqual(sync!.record('documents', ID)!.data!['access'])
    await expect(sync!.record('documents', ID)!.data!['owner']).toBe('bo')
  },
}
