import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { navigate } from '../../src/lib/router.ts'
import { getState, update } from '../../src/lib/store.ts'
import { page } from '../../src/pages/StoryPage.tsx'
import { addDeck } from '../../src/pages/workspace/documents/storySetups.ts'

export default { title: 'Checks/Home', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

const button = (root, name) => root.findByRole('button', { name })
const click = async target => userEvent.click(await target)
const menu = name => screen.findByRole('menuitem', { name })
const option = name => screen.findByRole('menuitemradio', { name })
const tick = name => screen.findByRole('menuitemcheckbox', { name })

export const FirstDocument = {
  ...page('/workspace', { fresh: true }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await click(button(c, /^Create document/))
    const title = await c.findByRole('textbox', { name: 'Title' })
    await userEvent.type(title, 'How to onboard a client')
    await userEvent.keyboard('{Escape}{Escape}')
    await click(c.findByRole('tab', { name: 'Documents' }))
    const list = within(await c.findByRole('table', { name: 'Workspace documents' }))
    await expect(list.getByRole('link', { name: 'How to onboard a client' })).toBeVisible()
    await click(c.findByRole('tab', { name: 'Overview' }))
    await click(button(c, 'Choose documents'))
    await click(tick('How to onboard a client'))
    await userEvent.keyboard('{Escape}')
    const pins = within(await c.findByRole('group', { name: 'Pinned documents' }))
    await expect(pins.getByRole('link', { name: /^How to onboard a client/ })).toBeVisible()
    navigate('/team/' + getState().teams[0].id)
    await expect(await button(c, /^Create document/)).toBeVisible()
    await expect(c.queryByRole('link', { name: /^How to onboard/ })).toBeNull()
  },
}

export const EmptyHomeSections = {
  ...page('/workspace', { fresh: true }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    for (const name of ['Pinned documents', 'Recently updated', 'Project updates']) {
      const section = await c.findByRole('region', { name })
      await expect(section).toBeVisible()
      await expect(within(section).getAllByRole('button').filter(b => b.getAttribute('aria-expanded') === null).length).toBeLessThanOrEqual(1)
    }
    await expect(c.queryByRole('button', { name: 'Dismiss' })).toBeNull()
    await expect(c.getAllByRole('button', { name: /^(Create document|New document)/ }).length).toBe(1)
    const tops = ['Pinned documents', 'Recently updated', 'Project updates'].map(name => c.getByRole('region', { name }))
    const gap = (above, below) => below.querySelector('h2').getBoundingClientRect().top - above.querySelector('.empty-inline').getBoundingClientRect().bottom
    await expect(Math.round(gap(tops[0], tops[1]))).toBe(Math.round(gap(tops[1], tops[2])))
    for (const section of tops) await expect(within(section).queryByRole('button', { name: 'Open menu' })).toBeNull()
    await expect(await button(c, 'Add to workspace home')).toBeVisible()
    await expect(await button(c, /Agent/)).toBeVisible()
    await click(button(c, 'Add to workspace home'))
    await expect(screen.queryByRole('menuitem', { name: 'Show pinned documents' })).toBeNull()
    await userEvent.keyboard('{Escape}')
    await click(button(within(c.getByRole('region', { name: 'Project updates' })), /^New project/))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeVisible())
  },
}

export const PrivateDraft = {
  ...page('/document/new'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(await c.findByRole('textbox', { name: 'Title' }), 'My private notes')
    navigate('/workspace')
    await click(button(c, 'Edit pins'))
    const picker = within(await screen.findByRole('menu', { name: 'Workspace pins' }))
    await expect(picker.queryByRole('menuitemcheckbox', { name: 'My private notes' })).toBeNull()
    await expect(picker.queryByRole('menuitemcheckbox', { name: 'January client letter' })).toBeNull()
    await userEvent.keyboard('{Escape}')
    await click(c.findByRole('tab', { name: 'Documents' }))
    await c.findByRole('table', { name: 'Workspace documents' })
    await expect(c.queryByRole('link', { name: 'My private notes' })).toBeNull()
    navigate('/documents?tab=mine')
    await expect(await c.findByRole('link', { name: 'My private notes' })).toBeVisible()
  },
}

export const TeamPins = {
  ...page('/team/mkt'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await click(button(c, 'Choose documents'))
    const picker = within(await screen.findByRole('menu', { name: 'Advisory pins' }))
    await expect(picker.queryByRole('menuitemcheckbox', { name: 'Client handbook' })).toBeNull()
    await userEvent.type(screen.getByPlaceholderText('Search documents…'), 'house{Enter}')
    await expect(picker.getByRole('menuitemcheckbox', { name: 'House style guide' })).toBeChecked()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(c.getByRole('button', { name: 'Edit pins' })).toHaveFocus())
    const pins = within(c.getByRole('group', { name: 'Pinned documents' }))
    await expect(pins.getByRole('link', { name: /^House style guide/ })).toBeVisible()
    navigate('/workspace')
    await button(c, 'Workspace options')
    await expect(c.queryByRole('link', { name: /^House style guide/ })).toBeNull()
    navigate('/team/mkt')
    await button(c, 'Team options')
    await click(button(c, 'Edit pins'))
    await click(tick('House style guide'))
    await expect(await tick('House style guide')).not.toBeChecked()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(c.getByRole('button', { name: 'Choose documents' })).toHaveFocus())
  },
}

export const TabScroll = {
  ...page('/team/mkt'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const panel = await c.findByRole('tabpanel')
    panel.scrollTop = panel.scrollHeight
    await new Promise(resolve => requestAnimationFrame(resolve))
    const position = panel.scrollTop
    await expect(position).toBeGreaterThan(0)
    await click(c.findByRole('tab', { name: 'Documents' }))
    await c.findByRole('table', { name: 'Advisory documents' })
    await expect(panel.scrollTop).toBe(0)
    await click(c.findByRole('tab', { name: 'Overview' }))
    await button(c, 'Choose documents')
    await waitFor(() => expect(panel.scrollTop).toBe(position))
  },
}

export const DocumentDisplay = {
  ...page('/workspace'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const overview = await c.findByRole('tab', { name: 'Overview' })
    overview.focus()
    await userEvent.keyboard('{ArrowRight}')
    await c.findByRole('table', { name: 'Workspace documents' })
    await expect(c.getByRole('tab', { name: 'Documents' })).toHaveFocus()
    await userEvent.keyboard('f')
    await click(menu('Owner'))
    await click(tick('Lan Nguyễn'))
    await c.findByRole('link', { name: 'Writing project updates' })
    await expect(c.queryByRole('link', { name: 'Email review checklist' })).toBeNull()
    await click(button(c, 'is'))
    await expect(c.queryByRole('link', { name: 'Writing project updates' })).toBeNull()
    await click(button(c, 'Clear filters'))
    await click(button(c, 'Display'))
    const display = within(await screen.findByRole('dialog', { name: 'Display options' }))
    await click(button(display, 'Grouping: Recency'))
    await click(option('Owner'))
    await click(button(display, 'Created'))
    await userEvent.keyboard('{Escape}')
    await expect(c.queryByRole('columnheader', { name: 'Created' })).toBeNull()
    await click(c.findByRole('link', { name: 'Writing project updates' }))
    await c.findByRole('textbox', { name: 'Title' })
    await userEvent.keyboard('{Escape}')
    await c.findByRole('rowgroup', { name: 'Lan Nguyễn' })
    await expect(c.queryByRole('columnheader', { name: 'Created' })).toBeNull()
    await click(button(c, 'Display'))
    await click(button(screen, 'Reset to default'))
    await userEvent.keyboard('{Escape}')
    await expect(await c.findByRole('columnheader', { name: 'Created' })).toBeVisible()
  },
}

export const TeamTabs = {
  ...page('/team/mkt?tab=documents'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('table', { name: 'Advisory documents' })
    await expect(c.getByRole('link', { name: 'Advisory Documents' })).toHaveAttribute('aria-current', 'page')
    await click(button(c, 'Display'))
    await click(button(screen, 'Grouping: Recency'))
    await click(option('Project'))
    await userEvent.keyboard('{Escape}')
    await c.findByRole('rowgroup', { name: 'Tax alert' })
    c.getByRole('tab', { name: 'Documents' }).focus()
    await userEvent.keyboard('{ArrowRight}')
    await button(c, 'New automation')
    await expect(c.getByRole('tab', { name: 'Automations' })).toHaveFocus()
    await userEvent.keyboard('{ArrowLeft}')
    await c.findByRole('rowgroup', { name: 'Tax alert' })
    await expect(location.hash).toBe('#/team/mkt/documents')
    await expect(c.getByRole('tab', { name: 'Documents' })).toHaveFocus()
    await userEvent.keyboard('gm')
    await c.findByRole('checkbox', { name: 'Select ADV-1' })
    await userEvent.keyboard('gh')
    await expect(await button(c, 'Copy workspace URL')).toBeVisible()
    await click(c.findByRole('tab', { name: 'Documents' }))
    await expect(await c.findByRole('rowgroup', { name: 'This month' })).toBeVisible()
  },
}

export const DocumentActions = {
  ...page('/workspace?tab=documents'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const docs = within(await c.findByRole('table', { name: 'Workspace documents' }))
    docs.getByRole('link', { name: 'Writing project updates' }).focus()
    await userEvent.keyboard('{ArrowDown}')
    await expect(docs.getByRole('row', { name: /Email review checklist/ })).toHaveFocus()
    await userEvent.keyboard('{Shift>}r{/Shift}')
    const title = await screen.findByRole('textbox', { name: 'Document title' })
    await userEvent.clear(title)
    await userEvent.type(title, 'Review a draft{Enter}')
    const renamed = await docs.findByRole('link', { name: 'Review a draft' })
    renamed.focus()
    await userEvent.keyboard('{Alt>}f{/Alt}{Shift>}s{/Shift}{Shift>}h{/Shift}')
    await click(tick('Tomorrow'))
    renamed.focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await expect(await menu(/^Unfavorite/)).toBeVisible()
    await expect(await menu(/^Subscribe/)).toBeVisible()
    await click(menu(/^Remind me/))
    await expect(await tick('Tomorrow')).toBeChecked()
    await userEvent.keyboard('{Escape}{Escape}')
    await click(c.findByRole('tab', { name: 'Overview' }))
    const recent = within(await c.findByRole('region', { name: 'Recently updated' }))
    await expect(recent.getByRole('link', { name: /^Review a draft/ })).toBeVisible()
  },
}

export const Sections = {
  ...page('/workspace'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await click(button(c, 'Add to workspace home'))
    await click(menu('New section'))
    const named = await screen.findByRole('textbox', { name: 'Section name' })
    await expect(named).toBeRequired()
    await expect(named.closest('.fld').querySelector('.fld-req')).not.toBeNull()
    await userEvent.type(named, 'Guides{Enter}')
    await click(button(c, 'Add to workspace home'))
    await click(menu('New section'))
    const duplicate = await screen.findByRole('textbox', { name: 'Section name' })
    await userEvent.type(duplicate, ' guides ')
    await click(button(screen, 'Add section'))
    await expect(duplicate).toHaveAttribute('aria-invalid', 'true')
    await expect(duplicate).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await click(button(c, 'Add to Guides'))
    await click(menu('Existing documents'))
    await click(menu('Writing project updates'))
    const section = within(await c.findByRole('region', { name: 'Guides' }))
    await expect(section.getByRole('link', { name: 'Writing project updates' })).toBeVisible()
    await click(button(c, 'Guides'))
    await expect(c.getByRole('button', { name: 'Guides' })).toHaveAttribute('aria-expanded', 'false')
    await click(button(c, 'Add to Guides'))
    await click(menu('New link…'))
    const url = await screen.findByRole('textbox', { name: 'URL' })
    await expect(url).toBeRequired()
    await expect(url.closest('.fld').querySelector('.fld-req')).not.toBeNull()
    await expect(screen.getByRole('textbox', { name: 'Title (optional)' })).not.toBeRequired()
    await userEvent.type(url, 'file:///tmp/draft')
    await click(button(screen, 'Add link'))
    await expect(url).toHaveAttribute('aria-invalid', 'true')
    await userEvent.clear(url)
    await userEvent.type(url, 'https://example.org/handbook')
    await userEvent.type(screen.getByRole('textbox', { name: 'Title (optional)' }), 'Handbook')
    await click(button(screen, 'Add link'))
    const link = await section.findByRole('link', { name: /Handbook/ })
    await expect(link).toHaveAttribute('href', 'https://example.org/handbook')
    await expect(link).toHaveAttribute('rel', 'noreferrer')
    await expect(c.getByRole('button', { name: 'Guides' })).toHaveAttribute('aria-expanded', 'true')
    await click(button(c, 'Guides section options'))
    await click(menu('Remove section'))
    await expect(c.queryByRole('region', { name: 'Guides' })).toBeNull()
    await click(button(screen, 'Undo'))
    await c.findByRole('region', { name: 'Guides' })
    navigate('/team/mkt')
    await button(c, 'Team options')
    await expect(c.queryByRole('region', { name: 'Guides' })).toBeNull()
  },
}

const report = (id, title, more) => ({ id, title, owner: null, pinned: false, body: [{ id: id + '-p', type: 'p', text: 'Findings from the thread' }],
  issue: null, project: null, team: null, draft: false, createdBy: 'legan', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), updatedBy: 'legan', touched: Date.now(), ...more })

export const RecentReports = {
  ...page('/workspace', { fresh: true, setup: () => update(s => ({ documents: [
    report('doc-run-a', 'Summary of the supplier calls'),
    report('doc-run-b', 'Summary of the alert thread', { project: s.projects[0]?.id ?? null, team: s.teams[0]?.id ?? null }),
    report('doc-mine', 'My meeting notes', { owner: s.session.me, createdBy: s.session.me, updatedBy: s.session.me, visibility: 'Only you', draft: true }),
    ...s.documents,
  ] })) }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const recent = within(await c.findByRole('table', { name: 'Recently updated documents' }))
    for (const name of ['Summary of the supplier calls', 'Summary of the alert thread', 'My meeting notes']) {
      await expect(recent.getByRole('link', { name: new RegExp(name) })).toBeVisible()
    }
    await expect(c.queryByText('Documents show here as people edit them')).toBeNull()
    const row = recent.getByRole('link', { name: /Summary of the supplier calls/ }).closest('tr')
    await expect(within(row).getAllByRole('cell').at(-1)).toHaveTextContent(/^Legan$/)
    await expect(row.querySelector('td:last-child svg, td:last-child img')).not.toBeNull()
  },
}

export const WorkspaceTabReports = {
  ...page('/workspace?tab=documents', { fresh: true, setup: () => update(s => ({
    settings: { ...s.settings, features: { ...s.settings.features, documents: { ...s.settings.features?.documents, access: 'Workspace' } } },
    documents: [
      report('doc-run-a', 'Summary of the supplier calls'),
      report('doc-run-b', 'Summary of the alert thread', { project: s.projects[0]?.id ?? null, team: s.teams[0]?.id ?? null }),
      ...s.documents,
    ],
  })) }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const list = within(await c.findByRole('table', { name: 'Workspace documents' }))
    const row = list.getByRole('link', { name: /Summary of the supplier calls/ }).closest('[role=row], tr')
    await expect(row).toHaveTextContent(/Legan/)
    await expect(row).not.toHaveTextContent(/No owner/)
    await expect(row).toHaveTextContent(/just now/)
    await expect(list.queryByRole('link', { name: /Summary of the alert thread/ })).toBeNull()
  },
}

export const OwnReportsWithoutAccess = {
  ...page('/documents?tab=mine', { fresh: true, setup: () => update(s => ({ documents: [report('doc-run-a', 'Summary of the supplier calls'), ...s.documents] })) }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(getState().settings.features?.documents?.access ?? 'Only me').toBe('Only me')
    await expect(await c.findByRole('link', { name: /Summary of the supplier calls/ })).toBeVisible()
    navigate('/workspace')
    const recent = within(await c.findByRole('table', { name: 'Recently updated documents' }))
    const row = recent.getByRole('link', { name: /Summary of the supplier calls/ }).closest('tr')
    await expect(within(row).getAllByRole('cell').at(-1)).toHaveTextContent(/^Legan$/)
  },
}

export const PinsWhenDocumentsExist = {
  ...page('/workspace', { fresh: true, setup: () => update(s => ({ documents: [report('doc-run-a', 'Summary of the supplier calls'), ...s.documents] })) }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const pins = within(await c.findByRole('region', { name: 'Pinned documents' }))
    await expect(pins.getByText('Pin the documents everyone uses most')).toBeVisible()
    await expect(pins.queryByRole('button', { name: /^Create document/ })).toBeNull()
    await userEvent.click(pins.getByRole('button', { name: 'Choose documents' }))
    await waitFor(() => expect(screen.getByRole('menu', { name: 'Workspace pins' })).toBeVisible())
  },
}

export const RecentDeckIcon = {
  ...page('/documents', { setup: () => addDeck() }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const listed = (await c.findByRole('link', { name: 'Thâm nhập chuỗi nhà thuốc bán lẻ' })).closest('[role=row]').querySelector('.wx-ico svg').innerHTML
    navigate('/workspace')
    const recent = within(await c.findByRole('table', { name: 'Recently updated documents' }))
    const row = recent.getByRole('link', { name: /Thâm nhập chuỗi nhà thuốc bán lẻ/ })
    await expect(row.querySelector('svg').innerHTML).toBe(listed)
  },
}

export const HomeRecentDeck = { ...page('/workspace', { setup: () => addDeck() }) }
