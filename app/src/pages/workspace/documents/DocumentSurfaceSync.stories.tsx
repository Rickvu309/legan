import { useEffect, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor } from 'storybook/test'
import { getState, update } from '../../../lib/store.ts'
import { remote, startRemote } from '../../../lib/remote/index.ts'
import { standInSync } from '../../../lib/remote/testing/sync.ts'
import { pageParameters } from '../../StoryPage.jsx'
import { DocPage } from './index.ts'
import type { Block } from '../../../../../shared/index.ts'

const meta = {
  title: 'Checks/Document sync',
  id: 'checks-document-sync',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const ID = 'kiosk-plan'
const OURS = 'Open at seven.'
const THEIRS = 'Open at eight.'
const TYPED = ' Bring cups.'
let sync: ReturnType<typeof standInSync> | null = null
let started: string | null = null

const block = (text: string): Block => ({ id: 'plan-1', type: 'p', text })
const stored = () => getState().documents.find(d => d.id === ID)
const textOf = (body: unknown) => ((body ?? []) as { text?: string }[]).map(b => b.text).join('\n').replace(/\u00a0/g, ' ')
const saves = () => sync!.saves.filter(s => s.id === ID)
const versions = (reason: string) => sync!.versions.filter(v => v.id === ID && v.reason === reason)

function Synced() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let live = true
    const stand = standInSync()
    sync = stand
    started = null
    startRemote({ EventSource: stand.EventSource as unknown as NonNullable<Parameters<typeof startRemote>[0]>['EventSource'], leave: () => {}, replaceAddress: () => {}, indexedDB: null, storage: stand.storage as unknown as Storage }).then(result => {
      started = result.state
      if (!live || result.state !== 'signed-in') return
      const me = getState().session.me
      update(s => ({ documents: [{ id: ID, title: 'Kiosk plan', owner: me, pinned: false, body: [block(OURS)], updated: 'Jan 15', group: 'week', touched: Date.now() }, ...s.documents] }))
      setReady(true)
    })
    return () => {
      live = false
      stand.restore()
    }
  }, [])
  if (!ready) return null
  return <div className="story-page" style={{ display: 'flex', flex: 1, height: '100dvh' }}><DocPage documentId={ID} params={{ id: ID }} query={{}} /></div>
}

async function typeAtEnd(canvasElement: HTMLElement) {
  await waitFor(() => expect(started, 'the sync client started signed in').toBe('signed-in'), { timeout: 5000 })
  await waitFor(() => {
    const server = sync!.record('documents', ID)
    expect(server?.data!['viewed'], 'the opened document reached the stand-in server').toBeTruthy()
    expect(remote()!.current('documents', ID).rev, 'the page has the server revision').toBe(server!.rev)
  }, { timeout: 5000 })
  const editable = await waitFor(() => {
    const found = [...canvasElement.querySelectorAll('.ws-editor [data-block]')].find(el => el.textContent === OURS)
    expect(found, 'the editor shows the stored text').toBeTruthy()
    return found
  }, { timeout: 5000 })
  const rev = sync!.record('documents', ID)!.rev
  await userEvent.click(editable!)
  await userEvent.keyboard('{End}' + TYPED)
  return rev
}

export const TypedOverAnotherWritersBody: Story = {
  render: () => <Synced />,
  play: async ({ canvasElement }) => {
    const rev = await typeAtEnd(canvasElement)
    expect(saves(), 'nothing was saved before the other writer').toHaveLength(0)
    expect(remote()!.held('documents', ID), 'the typed text is still buffered').toBeNull()
    expect(sync!.write('documents', ID, { body: [block(THEIRS)] })!.status, 'the other writer saved').toBe('applied')
    await waitFor(() => expect(textOf(stored()?.body), 'their body reached the page').toBe(THEIRS))
    expect(remote()!.held('documents', ID), 'their body arrived while the typed text was still buffered').toBeNull()
    await waitFor(() => expect(versions('conflict'), 'the typed text was kept as a conflict version').toHaveLength(1), { timeout: 8000 })
    expect(textOf(versions('conflict')[0]!.content), 'the conflict version holds the typed text').toBe(OURS + TYPED)
    expect(saves(), 'one save, on the revision the text was typed over').toEqual([{ id: ID, baseRev: rev }])
    expect(textOf(sync!.record('documents', ID)!.data!['body']), 'their body stays on the server').toBe(THEIRS)
  },
}

export const TypedWithNoOtherWriter: Story = {
  render: () => <Synced />,
  play: async ({ canvasElement }) => {
    const rev = await typeAtEnd(canvasElement)
    await waitFor(() => expect(versions('saved'), 'the typed text was saved as a version').toHaveLength(1), { timeout: 8000 })
    expect(textOf(versions('saved')[0]!.content), 'the saved version holds the typed text').toBe(OURS + TYPED)
    expect(saves(), 'one save, on the revision the text was typed over').toEqual([{ id: ID, baseRev: rev }])
    expect(textOf(sync!.record('documents', ID)!.data!['body']), 'the typed text is the server body').toBe(OURS + TYPED)
    expect(versions('conflict'), 'no conflict version').toHaveLength(0)
  },
}
