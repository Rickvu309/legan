import { useMemo, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import type { Block } from '../../../../../shared/index.ts'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, reset, update, useStore } from '../../../lib/store.ts'
import { pageParameters } from '../../StoryPage.jsx'
import { DocPage } from '../../workspace/documents/index.ts'
import { DocumentPane } from './DocumentPane.tsx'

export default {
  title: 'Pages/Outline beside a pane',
  id: 'pages-outline-beside-pane',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const PAGE = 'outline-page'
const PANE = 'outline-pane'
const PAGE_HEADINGS = ['Where the kiosk stands', 'What changed in December', 'What the regulars told us']
const PANE_HEADINGS = ['Launch dates', 'Who signs off', 'Open risks']
const LINE = 'Morning sales held at 410 cups a day through November, with the queue peaking at 7:40 on most weekdays.'

function addDocument(id: string, title: string, headings: string[]) {
  const me = getState().session.me
  let n = 0
  const block = (type: 'h' | 'p', text: string): Block => ({ id: `${id}-${++n}`, type, text })
  const body = headings.flatMap(heading => [block('h', heading), block('p', LINE), block('p', LINE)])
  update(s => ({ documents: [{
    id, title, owner: me, pinned: false, body, team: 'mkt', visibility: 'Marketing',
    revision: 1, revisions: [{ n: 1, who: me, date: 'Jan 15, 2027', body }], updated: 'Jan 15', group: 'week', touched: Date.now(),
  }, ...s.documents] }))
}

function Pane() {
  const doc = useStore(s => s.documents.find(d => d.id === PANE))
  const docs = useMemo(() => (doc ? [doc] : []), [doc])
  const [tab, setTab] = useState(PANE)
  return <DocumentPane docs={docs} tab={tab} onTab={setTab} expanded={false} onExpand={() => {}} onClose={() => {}} narrow onAskLegan={() => {}} />
}

function PageAndPane() {
  useState(() => {
    reset()
    update(s => ({ session: { ...s.session, signedIn: true } }))
    addDocument(PANE, 'Launch plan', PANE_HEADINGS)
    addDocument(PAGE, 'Riverside kiosk field notes', PAGE_HEADINGS)
  })
  return (
    <div style={{ display: 'flex', height: '100dvh', background: 'var(--shell)' }}>
      <div className="story-page" style={{ display: 'flex', flex: 1, minWidth: 0 }}>
        <DocPage documentId={PAGE} params={{ id: PAGE }} query={{}} />
      </div>
      <div className="story-pane" style={{ display: 'none', flex: '0 1 390px', minWidth: 0 }}>
        <Pane />
      </div>
    </div>
  )
}

export const OutlineBesidePane: Story = {
  name: "Outline, beside the agent's document pane, lists the page's headings",
  render: () => <PageAndPane />,
  play: async ({ canvasElement }) => {
    const page = canvasElement.querySelector<HTMLElement>('.story-page')!
    const pane = canvasElement.querySelector<HTMLElement>('.story-pane')!
    page.style.flex = '0 1 390px'
    pane.style.display = 'flex'
    await settle()
    try {
      await sideBySide(canvasElement)
    } finally {
      page.style.flex = '1'
      pane.style.display = 'none'
      await settle()
    }
  },
}

const settle = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))

async function sideBySide(canvasElement: HTMLElement) {
  const page = within(canvasElement.querySelector<HTMLElement>('.story-page')!)
  const pane = within(canvasElement.querySelector<HTMLElement>('.story-pane')!)
  await pane.findByText(PANE_HEADINGS[0]!)
  await page.findByText(PAGE_HEADINGS[0]!)
  await userEvent.click(await page.findByRole('button', { name: 'Document options' }))
  const menu = await screen.findByRole('menu', { name: 'Document options' })
  await userEvent.click(await within(menu).findByRole('menuitem', { name: 'Outline' }))
  const outline = await screen.findByRole('menu', { name: 'Outline' })
  await expect(within(outline).getAllByRole('menuitem').map(item => item.textContent), "the page's headings, not the pane's").toEqual(PAGE_HEADINGS)
  await userEvent.keyboard('{Escape}')
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
}
