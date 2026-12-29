import { useEffect, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { OverlayHost } from '../../../design-system/index.ts'
import { startRemote } from '../../../lib/remote/index.ts'
import { standInSync } from '../../../lib/remote/testing/sync.ts'
import { getState, useStore } from '../../../lib/store.ts'
import { pageParameters } from '../../StoryPage.tsx'
import { DocHistory } from './DocHistory.tsx'
import { DocPage } from './index.ts'

const meta = {
  title: 'Pages/Document history when a save is refused',
  id: 'pages-document-history-refused',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type Refusal = { status: number; code: string; message: string }

const id = 'opening-plan'
const title = 'Opening plan'
const timeout = { timeout: 8000 }

function Page({ refusal }: { refusal: Refusal }) {
  const [ready, setReady] = useState(false)
  const doc = useStore(s => s.documents.find(one => one.id === id))
  useEffect(() => {
    const data = { title, owner: getState().session.me, body: [{ id: 'hours', type: 'p', text: 'Open at seven.' }], pinned: false, updated: 'Jan 15', group: 'week', touched: Date.now() }
    const stand = standInSync({ records: [{ collection: 'documents', id, data }] })
    const { storage } = stand
    const send = globalThis.fetch
    const { status, code, message } = refusal
    globalThis.fetch = async (url, init) => String(url).endsWith(`/documents/${id}/save`) ? Response.json({ error: { code, message } }, { status }) : send(url, init)
    let live = true
    const started = startRemote({
      EventSource: stand.EventSource as unknown as NonNullable<Parameters<typeof startRemote>[0]>['EventSource'],
      storage: {
        get length() { return storage.length },
        key: storage.key, getItem: key => storage.getItem(key) ?? null, setItem: storage.setItem, removeItem: storage.removeItem,
      },
      indexedDB: null, locks: null, handover: null, channel: () => null, leave: () => {}, replaceAddress: () => {},
    })
    void started.then(result => { if (live && result.state === 'signed-in') setReady(true) })
    return () => {
      live = false
      stand.restore()
      void started.then(result => { if (result.state === 'signed-in') result.client.stop() })
    }
  }, [refusal])
  return (
    <OverlayHost>
      {ready && <div className="story-page" style={{ display: 'flex', flex: 1, height: '100dvh' }}><DocPage documentId={id} params={{ id }} query={{}} /></div>}
      {ready && doc && <DocHistory doc={doc} onClose={() => {}} />}
    </OverlayHost>
  )
}

const refused = (name: string, refusal: Refusal, says: string): Story => ({
  render: () => <Page refusal={refusal} />,
  name,
  play: async () => {
    const history = within(await screen.findByRole('dialog', { name: `History for ${title}` }, timeout))
    const save = await history.findByRole('button', { name: 'Save version' })
    await userEvent.click(save)
    const message = await screen.findByText(says, { selector: '.toast span' }, timeout)
    await waitFor(() => expect(message).toBeVisible())
    await waitFor(() => expect(save).toBeEnabled())
    await waitFor(() => expect(history.getByText('No saved versions yet')).toBeVisible())
  },
})

export const PartTooLong = refused(
  'A version with a part that is too long',
  { status: 400, code: 'invalid_content', message: 'block 1: text is too long: at most 20,000 characters; block 4: it needs an id' },
  'Part of this can’t be saved. Block 1: text is too long: at most 20,000 characters. Change it, then try again.',
)

export const DocumentDeleted = refused(
  'A version of a document that was deleted meanwhile',
  { status: 404, code: 'not_found', message: 'Nothing is here.' },
  'Legan couldn’t find this. It may be deleted. Copy your text before you leave this page.',
)
