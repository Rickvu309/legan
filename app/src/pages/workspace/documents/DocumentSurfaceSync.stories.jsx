import { useEffect, useState } from 'react'
import { expect, userEvent, waitFor } from 'storybook/test'
import { getState, update } from '../../../lib/store.js'
import { remote, startRemote } from '../../../lib/remote/index.js'
import { standInSync } from '../../../lib/remote/testing/sync.js'
import { pageParameters } from '../../StoryPage.jsx'
import { DocPage } from './index.js'

export default {
  title: 'Checks/Document sync',
  id: 'checks-document-sync',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

const ID = 'kiosk-plan'
const OURS = 'Open at seven.'
const THEIRS = 'Open at eight.'
const TYPED = ' Bring cups.'
let sync = null

const block = text => ({ id: 'plan-1', type: 'p', text })
const stored = () => getState().documents.find(d => d.id === ID)
const textOf = body => (body ?? []).map(b => b.text).join('\n').replace(/\u00a0/g, ' ')
const conflicts = () => sync.versions.filter(v => v.reason === 'conflict')

function Synced() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let live = true
    const stand = standInSync()
    sync = stand
    startRemote({ EventSource: stand.EventSource, leave: () => {}, replaceAddress: () => {}, indexedDB: null, storage: stand.storage }).then(() => {
      if (!live) return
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

async function typeAtEnd(canvasElement) {
  await waitFor(() => expect(sync?.record('documents', ID), 'the document reached the stand-in server').not.toBeNull(), { timeout: 5000 })
  const editable = await waitFor(() => {
    const found = [...canvasElement.querySelectorAll('.ws-editor [data-block]')].find(el => el.textContent === OURS)
    expect(found, 'the editor shows the stored text').toBeTruthy()
    return found
  }, { timeout: 5000 })
  await userEvent.click(editable)
  await userEvent.keyboard('{End}' + TYPED)
}

export const TypedOverAnotherWritersBody = {
  render: () => <Synced />,
  play: async ({ canvasElement }) => {
    await typeAtEnd(canvasElement)
    sync.write('documents', ID, { body: [block(THEIRS)] })
    await waitFor(() => expect(textOf(stored()?.body), 'their body reached the page').toBe(THEIRS))
    expect(remote().held('documents', ID), 'their body arrived while the typed text was still buffered').toBeNull()
    await waitFor(() => expect(conflicts(), 'the typed text was kept as a conflict version').toHaveLength(1), { timeout: 8000 })
    expect(textOf(conflicts()[0].content), 'the conflict version holds the typed text').toBe(OURS + TYPED)
    expect(textOf(sync.record('documents', ID).data.body), 'their body stays on the server').toBe(THEIRS)
  },
}

export const TypedWithNoOtherWriter = {
  render: () => <Synced />,
  play: async ({ canvasElement }) => {
    await typeAtEnd(canvasElement)
    await waitFor(() => expect(textOf(sync.record('documents', ID).data.body), 'the typed text saved').toBe(OURS + TYPED), { timeout: 8000 })
    expect(conflicts(), 'no conflict version').toHaveLength(0)
  },
}
