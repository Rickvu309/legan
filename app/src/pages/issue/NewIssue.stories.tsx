import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, reset, update } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'

const meta = {
  title: 'Pages/New issue',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

async function compose(canvasElement: HTMLElement) {
  await within(canvasElement).findByRole('tab', { name: 'All issues' })
  await userEvent.keyboard('c')
  return within(await screen.findByRole('dialog', { name: 'New issue' }))
}

export const NewIssueComposer: Story = {
  ...page('/team/mkt/issues'),
  name: 'New issue',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    const title = dialog.getByRole('textbox', { name: 'Issue title' })
    await waitFor(() => expect(title).toHaveFocus())
    await userEvent.keyboard('Book the launch venue')
    await expect(title).toHaveValue('Book the launch venue')
  },
}

export const NewIssueExpanded: Story = {
  ...page('/team/mkt/issues'),
  name: 'New issue, expanded',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    await userEvent.click(dialog.getByRole('button', { name: 'Expand' }))
    await expect(dialog.getByRole('button', { name: 'Collapse' })).toBeVisible()
  },
}

export const NewIssueCreatedInAnotherTeam: Story = {
  ...page('/team/mkt/issues'),
  name: 'New issue, created in another team, leaves no draft behind',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    await userEvent.keyboard('Book the launch venue')
    const { teams } = getState()
    await userEvent.click(dialog.getByRole('button', { name: teams.find(team => team.id === 'mkt')!.key }))
    const items = await screen.findAllByRole('menuitemradio')
    await userEvent.click(items.find(item => item.getAttribute('aria-checked') !== 'true')!)
    await waitFor(() => expect(Object.keys(getState().issueDrafts)).not.toContain('mkt'))
    await expect(Object.values(getState().issueDrafts).map(draft => draft.title)).toEqual(['Book the launch venue'])
    await userEvent.click(dialog.getByRole('button', { name: 'Create issue' }))
    await waitFor(() => expect(getState().issues.some(issue => issue.title === 'Book the launch venue' && issue.team !== 'mkt')).toBe(true))
    await expect(getState().issueDrafts).toEqual({})
  },
}

export const NewIssueCreateAndBuild: Story = {
  ...page('/team/mkt/issues'),
  name: 'New issue, create and build',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    await userEvent.keyboard('Draft the launch FAQ')
    await userEvent.click(dialog.getByRole('button', { name: 'More create options' }))
    const build = await screen.findByRole('menuitem', { name: /Create issue & build/ })
    await expect(screen.getAllByRole('menuitem')).toHaveLength(1)
    await userEvent.click(build)
    const created = await screen.findByText(/^[A-Z]+-\d+ created$/)
    const id = created.textContent.split(' ')[0]
    await waitFor(() => expect(getState().issues.find(i => i.id === id)?.delegate).toBe('legan'))
  },
}

export const NewIssueMoreActions: Story = {
  ...page('/team/mkt/issues'),
  name: 'New issue, more actions',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    await userEvent.keyboard('Plan the webinar')
    await userEvent.click(dialog.getByRole('button', { name: 'More actions' }))
    const items = (await screen.findAllByRole('menuitem')).map(item => item.textContent.replace(/\s+/g, ''))
    await expect(items).toEqual(['SetduedateShiftD', 'Addlink…CtrlAltL', 'Addsub-issueCtrlShiftO'])
    await userEvent.click(screen.getByRole('menuitem', { name: /Add sub-issue/ }))
    const sub = dialog.getByRole('textbox', { name: 'Sub-issue 1 title' })
    await waitFor(() => expect(sub).toHaveFocus())
    await userEvent.keyboard('Book speakers{Control>}{Alt>}l{/Alt}{/Control}')
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Tax alert brief' }))
    await expect(dialog.getByRole('button', { name: 'Remove Tax alert brief' })).toBeVisible()
    await userEvent.click(dialog.getByRole('button', { name: 'Create issue' }))
    const created = await screen.findByText(/^[A-Z]+-\d+ created$/)
    const id = created.textContent.split(' ')[0]
    const issues = getState().issues
    await expect(issues.find(i => i.id === id)!.links).toEqual(['q1-brief'])
    await expect(issues.filter(i => i.parent === id).map(i => i.title)).toEqual(['Book speakers'])
  },
}

export const NewIssuePasteSubIssues: Story = {
  ...page('/team/mkt/issues'),
  name: 'New issue, split pasted lines into sub-issues',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    const before = getState().issues.length
    const sub = (n: number) => dialog.findByRole('textbox', { name: `Sub-issue ${n} title` })
    const split = { name: 'Split into 2 sub-issues' }
    await userEvent.keyboard('Launch plan{Control>}{Shift>}o{/Shift}{/Control}')
    const first = await sub(1)
    await waitFor(() => expect(first).toHaveFocus())
    await userEvent.paste('Draft\nReview')
    await expect(await dialog.findByRole('button', split)).toBeVisible()
    await userEvent.keyboard('!')
    await expect(dialog.queryByRole('button', split), 'typing takes the offer away').toBeNull()
    await userEvent.paste('Intro\nOutro')
    await expect(dialog.queryByRole('button', split), 'a title with words gets no offer').toBeNull()
    await userEvent.clear(first)
    await userEvent.paste('- Draft\r\n\r\n- Review\n')
    const button = await dialog.findByRole('button', split)
    const pasted = (first as HTMLInputElement).value
    await expect(dialog.queryByRole('textbox', { name: 'Sub-issue 2 title' }), 'nothing is split by itself').toBeNull()
    await userEvent.tab()
    await expect(button).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    const last = await sub(2)
    await waitFor(() => expect(last).toHaveFocus())
    await expect(await sub(1)).toHaveValue('Draft')
    await expect(last).toHaveValue('Review')
    await userEvent.keyboard('{Enter}')
    await waitFor(async () => expect(await sub(3)).toHaveFocus())
    await userEvent.keyboard('Book a room')
    await userEvent.type(dialog.getByRole('textbox', { name: 'Issue title' }), ' 2')
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(async () => expect(await sub(1)).toHaveFocus())
    await expect(await sub(1)).toHaveValue(pasted)
    await expect(await sub(2), 'a title typed after the split stays').toHaveValue('Book a room')
    await expect(dialog.queryByRole('textbox', { name: 'Sub-issue 3 title' })).toBeNull()
    await expect(dialog.getByRole('textbox', { name: 'Issue title' })).toHaveValue('Launch plan 2')
    await expect(getState().issues).toHaveLength(before)
  },
}

export const NewIssueSplitOffer: Story = {
  ...page('/team/mkt/issues'),
  name: 'New issue, the offer to split pasted lines',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    await userEvent.keyboard('Launch plan{Control>}{Shift>}o{/Shift}{/Control}')
    await waitFor(() => expect(dialog.getByRole('textbox', { name: 'Sub-issue 1 title' })).toHaveFocus())
    await userEvent.paste('Draft\nReview\nPublish')
    await expect(await dialog.findByRole('button', { name: 'Split into 3 sub-issues' })).toBeVisible()
  },
}

export const NewIssueTemplates: Story = {
  ...page('/team/mkt/issues'),
  name: 'New issue, templates',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    await userEvent.keyboard('{Control>}{Alt>}t{/Alt}{/Control}')
    const search = await screen.findByRole('textbox', { name: 'Apply template…' })
    await waitFor(() => expect(search).toHaveFocus())
    await expect(screen.getByText('Advisory', { selector: '.menu-label' })).toBeVisible()
    await userEvent.keyboard('client{Enter}')
    await expect(dialog.getByRole('textbox', { name: 'Issue title' })).toHaveValue('Client request')
    await expect(dialog.getByRole('button', { name: 'CL' })).toBeVisible()
  },
}

async function replaceOwnText(canvasElement: HTMLElement) {
  const dialog = await compose(canvasElement)
  const title = dialog.getByRole('textbox', { name: 'Issue title' })
  const description = dialog.getByRole('textbox', { name: 'Description' })
  await userEvent.type(title, 'Order cups')
  await userEvent.type(description, 'Forty, blue')
  await userEvent.keyboard('{Control>}{Alt>}t{/Alt}{/Control}')
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Apply template…' })).toHaveFocus())
  await userEvent.keyboard('client{Enter}')
  await expect(title).toHaveValue('Client request')
  await waitFor(() => expect(screen.getByText('Your text was replaced')).toBeVisible())
  return { dialog, title, description }
}

export const NewIssueTextReplaced: Story = {
  ...page('/team/mkt/issues'),
  name: 'New issue, text replaced by a template',
  play: async ({ canvasElement }) => {
    await replaceOwnText(canvasElement)
    await expect(screen.getByRole('button', { name: 'Undo' })).toBeVisible()
  },
}

export const NewIssueTemplateUndo: Story = {
  ...page('/team/mkt/issues'),
  name: 'New issue, text back after Undo',
  play: async ({ canvasElement }) => {
    const { dialog, title, description } = await replaceOwnText(canvasElement)
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await expect(title).toHaveValue('Order cups')
    await expect(description).toHaveValue('Forty, blue')
    await expect(dialog.getByRole('button', { name: 'ADV' })).toBeVisible()
  },
}

export const NewIssueTeamMenu: Story = {
  ...page('/team/mkt/issues'),
  name: 'New issue, team menu',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    await userEvent.click(dialog.getByRole('button', { name: 'ADV' }))
    await expect(await screen.findByRole('menuitemradio', { name: 'Advisory ADV' })).toHaveAttribute('aria-checked', 'true')
    await expect(screen.queryByRole('textbox', { name: /team/i })).toBeNull()
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Finance FIN' }))
    await expect(dialog.getByRole('button', { name: 'FIN' })).toBeVisible()
  },
}

export const NewIssueKeepsDraft: Story = {
  ...page('/team/mkt/issues'),
  name: 'New issue, draft kept',
  play: async ({ canvasElement }) => {
    const closed = () => waitFor(() => expect(screen.queryByRole('dialog', { name: 'New issue' })).toBeNull())
    await compose(canvasElement)
    await userEvent.keyboard('Check the venue{Escape}')
    await closed()
    let dialog = await compose(canvasElement)
    await expect(dialog.getByRole('textbox', { name: 'Issue title' })).toHaveValue('Check the venue')
    await userEvent.keyboard('{Escape}')
    await closed()
    actions.newIssue!({ team: 'mkt', description: 'Ask the venue about parking' })
    dialog = within(await screen.findByRole('dialog', { name: 'New issue' }))
    await expect(dialog.getByRole('textbox', { name: 'Issue title' })).toHaveValue('Check the venue')
    await expect(dialog.getByRole('textbox', { name: 'Description' })).toHaveValue('Ask the venue about parking')
    await userEvent.click(dialog.getByRole('button', { name: 'Create issue' }))
    await closed()
    dialog = await compose(canvasElement)
    await expect(dialog.getByRole('textbox', { name: 'Issue title' })).toHaveValue('')
  },
}

const ICON_ONLY: (string | null)[] = ['More actions', 'Attach file', 'More create options']
const chipWords = (foot: HTMLElement) => within(foot).getAllByRole('button')
  .filter(b => !ICON_ONLY.includes(b.getAttribute('aria-label')))
  .map(b => b.textContent.trim())

export const NewIssueChipWords: Story = {
  ...page('/team/mkt/issues'),
  name: 'New issue, every chip says what it is',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    const more = dialog.getAllByRole('button', { name: 'More actions' })
    await expect(more).toHaveLength(1)
    const words = chipWords(more[0]!.closest<HTMLElement>('.ni-chips')!)
    await expect(words.slice(1, 6)).toEqual(['Backlog', 'Priority', 'Assignee', 'Project', 'Labels'])
    await expect(words.every(Boolean)).toBe(true)
  },
}

export const NewIssueCodeModel: Story = {
  ...page('/team/mkt/issues'),
  name: 'New issue, Code uses the composer model chip',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    await userEvent.click(dialog.getByRole('tab', { name: 'Code' }))
    const chip = await dialog.findByRole('button', { name: 'Model: Claude Opus' })
    expect(chip).toHaveTextContent('Opus')
    expect(dialog.queryByText(/default/i)).toBeNull()
    await userEvent.click(chip)
    const menu = within(await screen.findByRole('menu'))
    expect(menu.getAllByText(/default/i).map(x => x.textContent)).toEqual(['Codex default'])
    await userEvent.click(menu.getByRole('menuitemradio', { name: 'Claude Sonnet' }))
    await dialog.findByRole('button', { name: 'Model: Claude Sonnet' })
    expect(getState().computer.models).toEqual(expect.not.objectContaining({ claude: 'sonnet' }))
  },
}

const openCode = () => { setTimeout(() => actions.newIssue!({ team: 'mkt', mode: 'action' }), 0) }
const codeTab = async () => {
  const dialog = within(await screen.findByRole('dialog', { name: 'New issue' }))
  await dialog.findByRole('textbox', { name: 'What should Legan do?' })
}
export const NewIssueCodeTab: Story = { ...page('/team/mkt/issues', { setup: openCode }), name: 'New issue, Code', play: codeTab }
export const NewIssueCodeTabDark: Story = { ...page('/team/mkt/issues', { setup: openCode }), name: 'New issue, Code, dark', globals: { theme: 'dark' } }

export const NewIssueCodeFooterOneStyle: Story = {
  ...page('/team/mkt/issues', { setup: openCode }),
  name: 'New issue, Code footer chips share one text style',
  play: async () => {
    const dialog = within(await screen.findByRole('dialog', { name: 'New issue' }))
    const chips = [dialog.getByRole('button', { name: 'No connection' }), dialog.getByRole('button', { name: /^Model: / }), dialog.getByRole('button', { name: 'Project' })]
    const text = (el: Element) => [...el.querySelectorAll('*')].find(n => n.childNodes[0]?.nodeType === 3 && n.textContent.trim()) ?? el
    const style = (el: Element) => { const c = getComputedStyle(text(el)); return [c.fontSize, c.fontWeight, c.color].join(' ') }
    expect(new Set(chips.map(style)).size).toBe(1)
    expect(new Set(chips.map(el => Math.round(el.getBoundingClientRect().height))).size).toBe(1)
  },
}

const LONG_PERSON = 'Maximiliana Okonkwo-Vandersteen'
const LONG_PROJECT = 'Regional partner onboarding for the spring trade fair season'
const LONG_LABEL = 'Needs approval from the partner desk'
const openLongChips = () => {
  update(s => ({
    people: s.people.map(p => p.id === 'ln' ? { ...p, name: LONG_PERSON } : p),
    projects: s.projects.map(p => p.id === 'q1-launch' ? { ...p, name: LONG_PROJECT } : p),
    labels: s.labels.map(l => l.id === 'brief' ? { ...l, name: LONG_LABEL } : l),
  }))
  setTimeout(() => actions.newIssue!({ team: 'mkt', status: 'in-progress', priority: 'high', assignee: 'ln', project: 'q1-launch', labels: ['brief'], due: '2026-12-24' }), 0)
}

export const NewIssueLongChips: Story = { ...page('/team/mkt/issues', { setup: openLongChips }), name: 'New issue, long chip values' }

export const NewIssueLongProjectHovered: Story = {
  ...NewIssueLongChips,
  name: 'New issue, a long project with the pointer on its chip',
  play: async () => {
    const dialog = within(await screen.findByRole('dialog', { name: 'New issue' }))
    const chip = await dialog.findByRole('button', { name: new RegExp(LONG_PROJECT) })
    await userEvent.hover(chip)
    const name = LONG_PROJECT + ' across the northern, central and southern regions and the annual partner meeting'
    update(s => ({ projects: s.projects.map(p => p.id === 'q1-launch' ? { ...p, name } : p) }))
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(name), { timeout: 3000 })
  },
}

const lineTops = (el: Element) => {
  const range = el.ownerDocument.createRange()
  range.selectNodeContents(el)
  return new Set([...range.getClientRects()].filter(r => r.width > 0).map(r => Math.round(r.top))).size
}

const chipsOneLine = async (doc: Document, { whole = [], someCut = false }: { whole?: string[]; someCut?: boolean } = {}) => {
  const dialog = within(await within(doc.body).findByRole('dialog', { name: 'New issue' }))
  const more = dialog.getByRole('button', { name: 'More actions' })
  const row = more.closest('.ni-chips')!
  const height = Math.round(more.getBoundingClientRect().height)
  const chips = [...row.querySelectorAll('.ni-chip')].filter(chip => chip !== more)
  await expect(chips).toHaveLength(7)
  const edge = row.getBoundingClientRect().right
  const taller = chips.map(chip => [chip.textContent.trim(), Math.round(chip.getBoundingClientRect().height)]).filter(([, h]) => h !== height).map(([said, h]) => said + ' is ' + h + 'px')
  await expect(taller.join(', '), 'every chip is ' + height + 'px tall, as More actions is').toBe('')
  const cut = []
  for (const chip of chips) {
    const label = chip.querySelector('.ni-chip-label')!
    const said = chip.textContent.trim()
    await expect(label, said + ' has a label').not.toBeNull()
    await expect(lineTops(label), said + ' is one line').toBe(1)
    await expect(chip.getBoundingClientRect().right, said + ' stays in the row').toBeLessThanOrEqual(edge + 0.5)
    if (label.scrollWidth > label.clientWidth) cut.push(label.textContent)
  }
  for (const name of whole) await expect(cut, name + ' shows whole').not.toContain(name)
  if (someCut) await expect(cut.length, 'a chip wider than its row is cut').toBeGreaterThan(0)
  const all = [...row.querySelectorAll('.ni-chip')]
  for (const name of cut) {
    const chip = chips.find(c => c.textContent.includes(name))!
    const top = Math.round(chip.getBoundingClientRect().top)
    const end = Math.max(...all.filter(c => Math.round(c.getBoundingClientRect().top) === top).map(c => c.getBoundingClientRect().right))
    await expect(edge - end, name + ' is cut only when its row is full').toBeLessThanOrEqual(1)
  }
  for (const name of cut) {
    const chip = chips.find(c => c.textContent.includes(name))!
    await expect(chip, name + ' keeps its full accessible name').toHaveAccessibleName(new RegExp(name))
    await userEvent.hover(chip)
    await waitFor(() => expect(within(doc.body).getAllByRole('tooltip'), name + ' shows one tooltip').toHaveLength(1), { timeout: 3000 })
    await expect(within(doc.body).getByRole('tooltip')).toHaveTextContent(name)
    await userEvent.unhover(chip)
    await waitFor(() => expect(within(doc.body).queryByRole('tooltip')).toBeNull())
  }
  const status = chips.find(c => c.textContent.includes('In Progress'))!
  await userEvent.hover(status)
  await new Promise(done => setTimeout(done, 900))
  await expect(within(doc.body).queryByRole('tooltip'), 'a whole chip shows no tooltip').toBeNull()
  await userEvent.unhover(status)
}

export const NewIssueChipsOneLine: Story = {
  ...page('/team/mkt/issues', { setup: openLongChips }),
  name: 'New issue, every chip is one line as tall as More actions, and a cut one names itself on hover',
  play: ({ canvasElement }) => chipsOneLine(canvasElement.ownerDocument, { whole: [LONG_PERSON, LONG_PROJECT, LONG_LABEL] }),
}

const LONG_CHIPS = 'pages--new-issue-long-chips'
const chipsAt = (width: number, title: string, expected: Parameters<typeof chipsOneLine>[1]): Story => ({
  ...inFrame(LONG_CHIPS, width, title),
  name: 'New issue at ' + width + 'px, every chip is one line and a cut one names itself on hover',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, LONG_CHIPS, (found: Document) => !!found.querySelector('.ni-chips'))
    await chipsOneLine(doc, expected)
  },
})

export const NewIssueChipsOneLineAt390 = chipsAt(390, 'New issue at 390px', { whole: [LONG_PERSON] })
export const NewIssueChipsOneLineAt320 = chipsAt(320, 'New issue at 320px', { someCut: true })

const WORK_ISSUE = 'pages--work-home-issue-tab'
export const NewIssueInWorkAt390: Story = {
  ...inFrame(WORK_ISSUE, 390, 'New issue in Work at 390px'),
  name: 'New issue in Work at 390px, the chips wrap side by side above Create issue',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, WORK_ISSUE, (found: Document) => !!found.querySelector('.ni-chips'))
    const row = doc.querySelector('.ni-chips')!
    await waitFor(() => {
      const chips = [...row.querySelectorAll('.ni-chip')].map(chip => chip.getBoundingClientRect())
      expect(chips.length).toBeGreaterThan(5)
      expect(new Set(chips.map(chip => Math.round(chip.top))).size, 'rows of chips').toBeLessThanOrEqual(3)
      expect(doc.querySelector('.ni-submit')!.getBoundingClientRect().top, 'Create issue sits under the chips').toBeGreaterThanOrEqual(row.getBoundingClientRect().bottom)
    })
  },
}

const TOO_LONG = 'This title is too long to save. The most is 500 characters.'

export const NewIssueTitleTooLong: Story = {
  ...page('/team/mkt/issues'),
  name: 'New issue, titles over the limit',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    const before = getState().issues.length
    const title = dialog.getByRole('textbox', { name: 'Issue title' })
    await userEvent.click(title)
    await userEvent.paste('Plan '.repeat(120))
    await expect(await dialog.findByRole('alert')).toHaveTextContent(TOO_LONG)
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await expect(getState().issues, 'nothing is made').toHaveLength(before)
    await expect(title, 'the typed title stays').toHaveValue('Plan '.repeat(120))
    await userEvent.clear(title)
    await userEvent.type(title, 'Plan')
    await waitFor(() => expect(dialog.queryByRole('alert')).toBeNull())
    await userEvent.keyboard('{Control>}{Shift>}o{/Shift}{/Control}')
    const sub = await dialog.findByRole('textbox', { name: 'Sub-issue 1 title' })
    await userEvent.click(sub)
    await userEvent.paste('Step '.repeat(120))
    await expect(await dialog.findByRole('alert')).toHaveTextContent(TOO_LONG)
    await expect(sub).toHaveAccessibleDescription(TOO_LONG)
  },
}

const CLEAR_WORDS = 'Everything you wrote and added here is removed. This can’t be undone.'
const clearForm = async (dialog: Awaited<ReturnType<typeof compose>>) => {
  await userEvent.click(dialog.getByRole('button', { name: 'More options' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Clear form' }))
}
const writtenIssue = async (canvasElement: HTMLElement) => {
  const dialog = await compose(canvasElement)
  await userEvent.type(dialog.getByRole('textbox', { name: 'Issue title' }), 'Book the launch venue')
  await userEvent.keyboard('{Control>}{Shift>}o{/Shift}{/Control}')
  await userEvent.type(await dialog.findByRole('textbox', { name: 'Sub-issue 1 title' }), 'Ask about parking')
  await clearForm(dialog)
  const question = within(await screen.findByRole('alertdialog', { name: 'Clear this form?' }))
  await waitFor(() => expect(question.getByText(CLEAR_WORDS)).toBeVisible())
  await waitFor(() => expect(question.getByRole('button', { name: 'Cancel' })).toHaveFocus())
  return { dialog, question }
}
const noClearQuestion = () => waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())

export const NewIssueClearForm: Story = {
  ...page('/team/mkt/issues'),
  name: 'New issue, Clear form asks and then clears everything',
  play: async ({ canvasElement }) => {
    const { dialog, question } = await writtenIssue(canvasElement)
    await userEvent.click(question.getByRole('button', { name: 'Clear form' }))
    await noClearQuestion()
    await expect(dialog.getByRole('textbox', { name: 'Issue title' })).toHaveValue('')
    await expect(dialog.queryByRole('textbox', { name: 'Sub-issue 1 title' })).toBeNull()
    await waitFor(() => expect(getState().issueDrafts).toEqual({}))
    await clearForm(dialog)
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: 'Clear form' })).toBeNull())
    await expect(screen.queryByRole('alertdialog'), 'an empty form clears without a question').toBeNull()
  },
}

export const NewIssueClearFormCanceled: Story = {
  ...page('/team/mkt/issues'),
  name: 'New issue, Clear form canceled keeps what was written',
  play: async ({ canvasElement }) => {
    const { dialog, question } = await writtenIssue(canvasElement)
    await userEvent.click(question.getByRole('button', { name: 'Cancel' }))
    await noClearQuestion()
    await expect(dialog.getByRole('textbox', { name: 'Issue title' })).toHaveValue('Book the launch venue')
    await expect(dialog.getByRole('textbox', { name: 'Sub-issue 1 title' })).toHaveValue('Ask about parking')
    await waitFor(() => expect(dialog.getByRole('button', { name: 'More options' })).toHaveFocus())
  },
}

export const NewIssueClearFormAsks: Story = {
  ...page('/team/mkt/issues'),
  name: 'New issue, the question before the form is cleared',
  play: async ({ canvasElement }) => { await writtenIssue(canvasElement) },
}

type Dialog = Awaited<ReturnType<typeof compose>>
type Written = 'Chat' | 'Code'
const ASKED = 'Compare the three offers for the kitchen'
const FIELD: Record<Written, string> = { Chat: 'Ask about your work…', Code: 'What should Legan do?' }
const issueWindow = async () => within(await screen.findByRole('dialog', { name: 'New issue' }))
const windowClosed = () => waitFor(() => expect(screen.queryByRole('dialog', { name: 'New issue' })).toBeNull())
const fieldOf = async (dialog: Dialog, tab: Written) => {
  await userEvent.click(dialog.getByRole('tab', { name: tab }))
  return dialog.findByRole('textbox', { name: FIELD[tab] })
}
const write = async (dialog: Dialog, tab: Written) => {
  const field = await fieldOf(dialog, tab)
  await userEvent.click(field)
  await userEvent.paste(ASKED)
  await expect(field).toHaveValue(ASKED)
}
const closeBeside = async () => {
  await userEvent.click(screen.getByRole('dialog', { name: 'New issue' }).closest('.scrim')!)
  await windowClosed()
  await expect(screen.queryByRole('alertdialog'), 'closing never asks').toBeNull()
}
const openAt = (mode: 'chat' | 'action') => {
  actions.newIssue!({ team: 'mkt', mode })
  return issueWindow()
}
const reloaded = () => {
  const { composerDrafts } = JSON.parse(JSON.stringify(getState())) as ReturnType<typeof getState>
  reset()
  update(s => ({ session: { ...s.session, signedIn: true }, composerDrafts }))
}
const keptIn = (tab: Written, mode: 'chat' | 'action'): Story => ({
  ...page('/team/mkt/issues'),
  name: `New issue, text in ${tab} is kept when the window closes and after a reload`,
  play: async ({ canvasElement }) => {
    await write(await compose(canvasElement), tab)
    await closeBeside()
    await expect(await fieldOf(await compose(canvasElement), tab)).toHaveValue(ASKED)
    await closeBeside()
    reloaded()
    const dialog = await openAt(mode)
    await expect(await dialog.findByRole('textbox', { name: FIELD[tab] })).toHaveValue(ASKED)
  },
})
export const NewIssueChatKept = keptIn('Chat', 'chat')
export const NewIssueCodeKept = keptIn('Code', 'action')

const sentFrom = (tab: Written, mode: 'chat' | 'action'): Story => ({
  ...page('/team/mkt/issues'),
  name: `New issue, text kept in ${tab} is gone once it was sent`,
  play: async ({ canvasElement }) => {
    await write(await compose(canvasElement), tab)
    await closeBeside()
    let dialog = await openAt(mode)
    await expect(await dialog.findByRole('textbox', { name: FIELD[tab] })).toHaveValue(ASKED)
    await userEvent.click(dialog.getByRole('button', { name: 'Send' }))
    await windowClosed()
    dialog = await openAt(mode)
    await expect(await dialog.findByRole('textbox', { name: FIELD[tab] })).toHaveValue('')
  },
})
export const NewIssueChatSent = sentFrom('Chat', 'chat')
export const NewIssueCodeSent = sentFrom('Code', 'action')

const refusing = () => {
  const { askLegan, startWork } = actions
  Object.assign(actions, { askLegan: () => undefined, startWork: () => null })
  return () => { Object.assign(actions, { askLegan, startWork }) }
}
const refusedIn = (tab: Written, mode: 'chat' | 'action'): Story => ({
  ...page('/team/mkt/issues', { beforeEach: refusing }),
  name: `New issue, text in ${tab} stays when sending is refused`,
  play: async ({ canvasElement }) => {
    let dialog = await compose(canvasElement)
    await write(dialog, tab)
    await userEvent.click(dialog.getByRole('button', { name: 'Send' }))
    await expect(dialog.getByRole('textbox', { name: FIELD[tab] })).toHaveValue(ASKED)
    await closeBeside()
    dialog = await openAt(mode)
    await expect(await dialog.findByRole('textbox', { name: FIELD[tab] })).toHaveValue(ASKED)
  },
})
export const NewIssueChatRefused = refusedIn('Chat', 'chat')
export const NewIssueCodeRefused = refusedIn('Code', 'action')

export const NewIssueChatCleared: Story = {
  ...page('/team/mkt/issues'),
  name: 'New issue, Clear form asks for kept text in Chat and removes it',
  play: async ({ canvasElement }) => {
    await write(await compose(canvasElement), 'Chat')
    await closeBeside()
    await clearForm(await compose(canvasElement))
    const question = within(await screen.findByRole('alertdialog', { name: 'Clear this form?' }))
    await userEvent.click(question.getByRole('button', { name: 'Clear form' }))
    await noClearQuestion()
    await closeBeside()
    const dialog = await openAt('chat')
    await expect(await dialog.findByRole('textbox', { name: FIELD.Chat })).toHaveValue('')
  },
}

export const NewIssueGivenTextBesideChat: Story = {
  ...page('/team/mkt/issues'),
  name: 'New issue, opened with a given text shows it and keeps the text in Chat',
  play: async ({ canvasElement }) => {
    await write(await compose(canvasElement), 'Chat')
    await closeBeside()
    actions.newIssue!({ team: 'mkt', description: 'Ask the venue about parking' })
    const dialog = await issueWindow()
    await expect(dialog.getByRole('tab', { name: 'Issue' })).toHaveAttribute('aria-selected', 'true')
    await expect(dialog.getByRole('textbox', { name: 'Description' })).toHaveValue('Ask the venue about parking')
    await expect(await fieldOf(dialog, 'Chat')).toHaveValue(ASKED)
  },
}

export const NewIssueChatReopened: Story = {
  ...page('/team/mkt/issues'),
  name: 'New issue, opened again with the kept text in Chat',
  play: async ({ canvasElement }) => {
    await write(await compose(canvasElement), 'Chat')
    await closeBeside()
    await expect(await fieldOf(await compose(canvasElement), 'Chat')).toHaveValue(ASKED)
  },
}

const noComputer = () => {
  const { canStartWork } = actions
  actions.canStartWork = () => false
  return () => { actions.canStartWork = canStartWork }
}
export const NewIssueChatNoComputer: Story = {
  ...page('/team/mkt/issues', { beforeEach: noComputer }),
  name: 'New issue, a chat no computer can take keeps the window with its text and files',
  play: async ({ canvasElement }) => {
    let dialog = await compose(canvasElement)
    await write(dialog, 'Chat')
    await userEvent.upload(dialog.getByLabelText('Attach files'), new File(['Row 14'], 'Offers.xlsx'))
    await dialog.findByRole('button', { name: 'Remove Offers.xlsx' })
    await userEvent.click(dialog.getByRole('button', { name: 'Send' }))
    await expect(getState().agentPanel, 'nothing was sent').toBeNull()
    await expect(dialog.getByRole('textbox', { name: FIELD.Chat })).toHaveValue(ASKED)
    await expect(dialog.getByRole('button', { name: 'Remove Offers.xlsx' })).toBeVisible()
    await closeBeside()
    dialog = await openAt('chat')
    await expect(await dialog.findByRole('textbox', { name: FIELD.Chat })).toHaveValue(ASKED)
  },
}

export const MissingIssueTitle: Story = {
  ...page('/team/mkt/issues'),
  name: 'New issue, missing title',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    await userEvent.click(dialog.getByRole('button', { name: 'Create issue' }))
    await expect(dialog.getByRole('textbox', { name: 'Issue title' })).toHaveClass('error')
  },
}
