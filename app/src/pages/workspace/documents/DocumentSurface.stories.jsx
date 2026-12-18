import { useState } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { getState, reset, update } from '../../../lib/store.js'
import { pageParameters } from '../../StoryPage.jsx'
import { DocumentSurface } from './index.js'
import { addDeck } from './storySetups.js'

export default {
  title: 'Pages/Document surface',
  id: 'pages-document-surface',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

const NOTES = [
  ['Where the kiosk stands', 'Morning sales held at 410 cups a day through November, with the queue peaking at 7:40.', 'The new oat milk option now makes up one order in five.'],
  ['What changed in December', 'Two school holidays moved the morning peak to 9:15 for most of the month.', 'Card payments passed cash for the first time, at 58 percent of orders.'],
  ['What the regulars told us', 'Most regulars want a loyalty stamp that works on the phone.', 'Several asked for a smaller cup at a lower price before 8:00.'],
  ['Stock and waste', 'Pastry waste fell from 14 to 9 items a day after the later delivery slot.', 'Milk orders now follow the weather forecast instead of a fixed list.'],
  ['Staffing', 'A second barista from 7:00 to 9:30 cut the longest wait from eleven minutes to six.', 'The Friday afternoon shift can drop to one person in January.'],
  ['Next steps', 'Trial the phone stamp card for four weeks starting the second Monday of January.', 'Price the small cup and test it on Tuesdays and Thursdays only.'],
]

function addFieldNotes() {
  const me = getState().session.me
  let n = 0
  const block = (type, text) => ({ id: 'notes-' + ++n, type, text })
  const body = NOTES.flatMap(([heading, ...lines]) => [block('h', heading), ...lines.map(line => block('p', line))])
  update(s => ({ documents: [{
    id: 'field-notes', title: 'Riverside kiosk field notes', owner: me, pinned: false, body, team: 'mkt', visibility: 'Marketing',
    revision: 1, revisions: [{ n: 1, who: me, date: 'Jan 15, 2027', body }], updated: 'Jan 15', group: 'week', touched: Date.now(),
  }, ...s.documents] }))
}

function Start({ setup, children }) {
  useState(() => {
    reset()
    update(s => ({ session: { ...s.session, signedIn: true } }))
    setup?.()
  })
  return <div style={{ display: 'flex', gap: 16, padding: 24, background: 'var(--shell)', minHeight: '100dvh', boxSizing: 'border-box' }}>{children}</div>
}

function Surface({ id, view: first, mode }) {
  const [view, setView] = useState(first)
  const [history, setHistory] = useState(false)
  return (
    <div style={{ display: 'flex', width: 560, height: 640, background: 'var(--panel)', borderRadius: 'var(--r-panel)', boxShadow: 'inset 0 0 0 1px var(--rule)', overflow: 'hidden' }}>
      <DocumentSurface id={id} view={view} onViewChange={setView} history={history} onHistoryChange={setHistory} mode={mode}
        onAskLegan={() => {}} onOpenPage={() => {}} />
    </div>
  )
}

export const Reading = {
  render: () => <Start setup={addFieldNotes}><Surface id="field-notes" /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Title' })).toHaveValue('Riverside kiosk field notes'))
    await expect(c.getByRole('textbox', { name: 'Title' })).not.toHaveAttribute('readonly')
    await expect(c.getByText('Most regulars want a loyalty stamp that works on the phone.')).toBeVisible()
    const views = c.getByRole('radiogroup', { name: 'View' })
    await expect(within(views).getByRole('radio', { name: 'Reading' })).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(within(views).getByRole('radio', { name: 'Layout' }))
    await waitFor(() => expect(c.getByRole('group', { name: 'Page controls' })).toBeVisible())
    await userEvent.keyboard('{ArrowLeft}')
    await waitFor(() => expect(c.getByRole('radio', { name: 'Reading' })).toHaveAttribute('aria-checked', 'true'))
    await expect(c.getByRole('radio', { name: 'Reading' })).toHaveFocus()
  },
}

export const Layout = {
  render: () => <Start setup={addFieldNotes}><Surface id="field-notes" view="layout" /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('group', { name: 'Page controls' })).toBeVisible())
    await expect(c.getByRole('region', { name: /^Page 1 of/ })).toBeVisible()
    await expect(c.getByRole('radio', { name: 'Layout' })).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(c.getByRole('radio', { name: 'Reading' }))
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Title' })).toBeVisible())
    await expect(c.queryByRole('group', { name: 'Page controls' })).toBeNull()
  },
}

export const Deck = {
  render: () => <Start setup={addDeck}><Surface id="market-entry-deck" /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 2,/ }))
    await expect(c.getByRole('button', { name: 'Layout: Action title' })).toBeVisible()
    await expect(c.getByRole('radio', { name: 'Layout' })).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(c.getByRole('radio', { name: 'Reading' }))
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Slide 2 title' })).toBeVisible())
    await expect(c.queryByRole('listbox', { name: 'Slides' })).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Open slide 4 in Layout' }))
    await waitFor(() => expect(c.getByRole('option', { name: /^Slide 4,/ })).toHaveAttribute('aria-selected', 'true'))
    await expect(c.getByRole('radio', { name: 'Layout' })).toHaveAttribute('aria-checked', 'true')
  },
}

export const OpenTwice = {
  name: 'Open twice, second is read-only',
  render: () => <Start setup={addFieldNotes}><Surface id="field-notes" /><Surface id="field-notes" /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByText('Read-only here. It’s open for editing elsewhere on this page.')).toBeVisible())
    const [editing, reading] = c.getAllByRole('textbox', { name: 'Title' })
    await expect(editing).not.toHaveAttribute('readonly')
    await expect(reading).toHaveAttribute('readonly')
    await expect(c.getAllByText(/^Read-only here/)).toHaveLength(1)
    await userEvent.type(editing, ', week 2')
    await waitFor(() => expect(reading).toHaveValue('Riverside kiosk field notes, week 2'))
    const [typed] = c.getAllByText('Most regulars want a loyalty stamp that works on the phone.')
    await userEvent.type(typed, ' Ask them again in January.')
    await waitFor(() => expect(c.getAllByText(/Ask them again in January\.$/)).toHaveLength(2))
  },
}

const LINE = 'Card payments passed cash for the first time, at 58 percent of orders.'

function sendServerEdit() {
  update(s => ({ documents: s.documents.map(d => d.id !== 'field-notes' ? d : {
    ...d,
    title: 'Riverside kiosk field notes, January',
    body: [
      ...d.body.map(b => b.text === LINE ? { ...b, text: LINE + ' Legan checked this against the till reports.' }
        : b.text.startsWith('Pastry waste') ? { ...b, text: 'Pastry waste fell from 14 to 8 items a day after the later delivery slot.' } : b),
      { id: 'notes-legan-1', type: 'p', text: 'Legan added a summary of the January trial at the end.', by: 'legan' },
    ],
  }) }))
}

export const ServerUpdate = {
  name: 'Server update arrives',
  render: () => <Start setup={addFieldNotes}><Surface id="field-notes" /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const line = await c.findByText(LINE)
    const scroller = line.closest('.ds-body')
    line.scrollIntoView({ block: 'center' })
    await waitFor(() => expect(scroller.scrollTop).toBeGreaterThan(0))
    const top = scroller.scrollTop
    line.focus()
    getSelection().setBaseAndExtent(line.firstChild, 5, line.firstChild, 13)
    await expect(getSelection().toString()).toBe('payments')
    sendServerEdit()
    await waitFor(() => expect(c.getByText(/Legan checked this against the till reports\.$/)).toBeVisible())
    await expect(c.getByText('Legan added a summary of the January trial at the end.')).toBeVisible()
    await expect(c.getByText(/^Pastry waste fell from 14 to 8/)).toBeVisible()
    await expect(c.getByRole('textbox', { name: 'Title' })).toHaveValue('Riverside kiosk field notes, January')
    await expect(c.getByText(/Legan checked this against the till reports\.$/)).toBe(line)
    await expect(line).toHaveFocus()
    await expect(getSelection().toString()).toBe('payments')
    await expect(Math.abs(scroller.scrollTop - top)).toBeLessThanOrEqual(1)
  },
}
