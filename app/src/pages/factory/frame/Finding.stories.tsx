import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getRoute } from '../../../lib/router.ts'
import { getState, update } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { smallProject } from '../home/storyRecords.ts'

const meta = { title: 'Pages/Factory finding', id: 'pages-factory-finding', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const palette = async () => {
  await waitFor(() => expect(actions.commandMenu).not.toBeNull())
  actions.commandMenu!()
  return within(await screen.findByRole('dialog', { name: 'Command menu' }))
}

const off = () => update(s => ({ settings: { ...s.settings, features: { ...s.settings.features, factory: { enabled: false } } } }))

export const ByKey: Story = {
  ...page('/issues'),
  name: 'A key typed without its dash opens the record',
  play: async () => {
    const menu = await palette()
    await userEvent.type(menu.getByRole('combobox'), 'req1')
    await expect(menu.getAllByRole('option')[0]).toHaveTextContent(/REQ-1, Requirement/)
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(getRoute().path).toBe('/requirement/REQ-1'))
  },
}

const TYPED = 'Đỗ'

const twoNames = () => update(s => {
  const [one] = s.requirements ?? []
  return { requirements: [...s.requirements ?? [], ...(one ? [
    { ...one, id: 'rqm-91', key: 'REQ-91', title: 'Do', updatedAt: '2030-01-02T08:00:00.000Z' },
    { ...one, id: 'rqm-92', key: 'REQ-92', title: TYPED, updatedAt: '2030-01-01T08:00:00.000Z' },
  ] : [])] }
})

const listedKeys = (root: Pick<typeof screen, 'getAllByRole'>) => root.getAllByRole('option').flatMap(one => /REQ-9\d/.exec(one.textContent)?.[0] ?? [])

export const AsTyped: Story = {
  ...page('/issues', { setup: () => { twoNames() } }),
  name: 'Enter in the command menu opens the record whose name has the letters as typed',
  play: async () => {
    const menu = await palette()
    await userEvent.type(menu.getByRole('combobox'), TYPED)
    await waitFor(() => expect(listedKeys(menu)).toEqual(['REQ-91', 'REQ-92']))
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(getRoute().path).toBe('/requirement/REQ-92'))
  },
}

export const AsTypedOnTheResultsPage: Story = {
  ...page('/factory/invoices/search', { setup: () => { twoNames() } }),
  name: 'Enter on the results page opens the record whose name has the letters as typed',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.type(await canvas.findByRole('combobox', { name: 'Search Invoice follow-ups' }), TYPED)
    await waitFor(() => expect(getRoute().query['q']).toBe(TYPED))
    const results = within(await canvas.findByRole('listbox', { name: 'Search results' }))
    await waitFor(() => expect(listedKeys(results)).toEqual(['REQ-91', 'REQ-92']))
    await expect(results.queryByRole('option', { selected: true })).toBeNull()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(getRoute().path).toBe('/requirement/REQ-92'))
  },
}

const inProject = async () => {
  await waitFor(() => expect(actions.commandMenu).not.toBeNull())
  actions.commandMenu!()
  return within(await screen.findByRole('dialog', { name: 'Search this project' }))
}

export const OneMeaningPerKey: Story = {
  ...page('/factory/invoices'),
  name: 'Inside the Factory each shortcut shows once',
  play: async () => {
    const menu = await inProject()
    await expect(menu.getByRole('option', { name: /^Go to Requirements/ })).toHaveTextContent('GthenR')
    const shown = menu.getAllByRole('option').map(one => one.querySelector('.cmdm-keys')?.textContent).filter(Boolean)
    await expect(shown.filter((keys, i) => shown.indexOf(keys) !== i)).toEqual([])
  },
}

export const RecentlyUpdated: Story = {
  ...page('/factory/invoices', { setup: () => {
    localStorage.removeItem('legan.factory.recent.invoices')
    smallProject()
  } }),
  name: 'Search starts with what was updated last, and a kind narrows it',
  play: async () => {
    const menu = await inProject()
    await waitFor(() => expect(menu.getByRole('group', { name: 'Recently updated' })).toBeVisible())
    await userEvent.click(menu.getByRole('tab', { name: 'Blueprints' }))
    await waitFor(() => expect(menu.getAllByRole('option').map(one => one.textContent)).toHaveLength(2))
  },
}

const NOWHERE = 'zebra parade'

export const NothingOfThisKind: Story = {
  ...page('/factory/invoices', { setup: smallProject }),
  name: 'With nothing of one kind, Enter searches every kind and keeps the words',
  play: async () => {
    const menu = await inProject()
    const field = menu.getByRole('combobox')
    await userEvent.type(field, 'late payment report')
    await userEvent.click(menu.getByRole('tab', { name: 'Work orders' }))
    const offers = within(await menu.findByRole('group', { name: 'Nothing matches in Work orders' }))
    const every = offers.getByRole('option', { name: 'Search every kind for “late payment report”' })
    await expect(every).toHaveAttribute('aria-selected', 'true')
    await expect(offers.getByRole('option', { name: 'Ask Legan about “late payment report”' })).toBeVisible()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(menu.getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true'))
    await expect(field).toHaveValue('late payment report')
    await expect(field).toHaveFocus()
    await waitFor(() => expect(menu.getAllByRole('option')[0]).toHaveTextContent('BP-2'))
  },
}

export const NothingAnywhere: Story = {
  ...page('/requirement/REQ-1', { setup: () => {
    smallProject()
    update({ composerDrafts: { 'factory-chat:invoices': 'Kept from before' } })
  } }),
  name: 'With nothing found, Enter opens Agents with the words in the box, after what was there, and sends nothing',
  play: async ({ canvasElement }) => {
    const menu = await inProject()
    await userEvent.type(menu.getByRole('combobox'), NOWHERE)
    const offers = within(await menu.findByRole('group', { name: 'No records match in this project' }))
    await expect(offers.getByRole('option', { name: `Ask Legan about “${NOWHERE}”` })).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(getRoute().path).toBe('/factory/invoices/agents'))
    const box = await within(canvasElement).findByRole('textbox', { name: /^Ask Legan/ })
    await expect(box).toHaveValue(`Kept from before\n${NOWHERE}`)
    await waitFor(() => expect(box).toHaveFocus())
    await expect(getState().agentSessions, 'nothing was sent').toHaveLength(0)
  },
}

export const NothingOnTheResultsPage: Story = {
  ...page('/factory/invoices/search?q=zebra', { setup: smallProject }),
  name: 'The results page offers to ask Legan when nothing matches',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Ask Legan about it' }))
    await expect(await within(canvasElement).findByRole('textbox', { name: /^Ask Legan/ })).toHaveValue('zebra')
  },
}

export const EveryResult: Story = {
  ...page('/factory/invoices', { setup: smallProject }),
  name: 'Every result opens inside the Factory, narrowed by kind, and a result opens its record',
  play: async ({ canvasElement }) => {
    const menu = await inProject()
    await userEvent.type(menu.getByRole('combobox'), 'invoice')
    await userEvent.click(await menu.findByRole('option', { name: 'See all results for “invoice”' }))
    await waitFor(() => expect(getRoute().path).toBe('/factory/invoices/search'))
    const canvas = within(canvasElement)
    const field = await canvas.findByRole('combobox', { name: 'Search Invoice follow-ups' })
    await expect(field).toHaveValue('invoice')
    await expect(canvas.getByRole('complementary', { name: 'Factory' })).toBeVisible()
    await userEvent.click(canvas.getByRole('tab', { name: /^Requirements/ }))
    await waitFor(() => expect(getRoute().query['type']).toBe('Requirement'))
    field.focus()
    await userEvent.keyboard('{ArrowDown}{Enter}')
    await waitFor(() => expect(getRoute().path).toMatch(/^\/requirement\/REQ-/))
  },
}

export const Results: Story = { ...page('/factory/invoices/search?q=remind', { setup: smallProject }), name: 'Factory results' }

export const ResultsOnAPhone: Story = {
  ...inFrame('pages-factory-finding--results', 390, 'Factory results at 390 px'),
  name: 'Factory results fit a phone',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-finding--results', (found: Document) => found.querySelector('.as-s-row'))
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(doc.documentElement.clientWidth)
  },
}

export const WithoutAProject: Story = {
  ...page('/factory/no-such-project', { setup: smallProject }),
  name: 'On a Factory page without a project, search stays in the Factory',
  play: async () => {
    await waitFor(() => expect(actions.commandMenu).not.toBeNull())
    actions.commandMenu!()
    const menu = within(await screen.findByRole('dialog', { name: 'Search the Factory' }))
    await expect(menu.queryByRole('option', { name: /^Go to / })).toBeNull()
    await userEvent.click(menu.getByRole('option', { name: 'Open Invoice follow-ups' }))
    await waitFor(() => expect(getRoute().path).toBe('/factory/invoices'))
  },
}

export const Shortcuts: Story = {
  ...page('/factory/invoices'),
  name: 'The shortcut sheet lists the Factory first',
  play: async () => {
    await waitFor(() => expect(actions.shortcuts).not.toBeNull())
    actions.shortcuts!()
    const sheet = within(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' }))
    await waitFor(() => expect(sheet.getByText('Go to requirements')).toBeVisible())
    await expect(sheet.queryByText('Go to reviews')).toBeNull()
  },
}

export const SearchPage: Story = {
  ...page('/search?q=reminder&type=factory'),
  name: 'Search finds Factory records under their own tab',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('tab', { name: 'Factory' })).toHaveAttribute('aria-selected', 'true')
    await expect((await canvas.findAllByRole('option', { name: /WO-1/ }))[0]).toBeVisible()
  },
}

export const SearchResults: Story = { ...page('/search?q=reminder&type=factory'), name: 'Search results' }

export const SearchOnAPhone: Story = {
  ...inFrame('pages-factory-finding--search-results', 390, 'Search at 390 px'),
  name: 'On a phone the results show',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-finding--search-results', (found: Document) => found.querySelector('.as-s-row'))
    await expect(doc.querySelector('.as-s-row')).toBeVisible()
  },
}

export const Off: Story = {
  ...page('/search?q=reminder', { setup: () => { off() } }),
  name: 'With the factory off, search has no Factory tab',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('tab', { name: 'Documents' })).toBeVisible()
    await expect(canvas.queryByRole('tab', { name: 'Factory' })).toBeNull()
  },
}

export const OpenRenamedIssue: Story = {
  ...page('/issues', { setup: () => { off() } }),
  name: 'With the Factory off, the command menu finds an issue renamed while typing',
  play: async () => {
    const menu = await palette()
    const field = menu.getByRole('combobox')
    await userEvent.type(field, 'open issue')
    const id = getState().issues[0]!.id
    const title = 'Check the Quokka renewal'
    update(s => ({ issues: s.issues.map(one => one.id === id ? { ...one, title } : one) }))
    await userEvent.keyboard('{Enter}')
    await expect(field).toHaveValue('')
    await userEvent.type(field, 'quokka')
    await expect(menu.getByRole('option', { selected: true })).toHaveTextContent(title)
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(getRoute().path).toBe('/issue/' + id))
  },
}
