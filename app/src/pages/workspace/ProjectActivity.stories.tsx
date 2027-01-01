import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { getState, update } from '../../lib/store.ts'

const meta = {
  title: 'Pages/Project activity',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const drafted = (health: string) => () => update(s => ({ drafts: { ...s.drafts, 'q1-launch': { health, by: null, author: 'me', lines: ['Weekly check-in.'], links: [] } } }))
const healthAt = (health: string, theme: string): Story => ({
  ...page('/project/q1-launch?tab=activity', { setup: drafted(health) }),
  name: 'Project update health ' + health + ' ' + theme,
  globals: { theme },
  play: async ({ canvasElement }) => {
    const composer = within(await within(canvasElement).findByRole('region', { name: 'New update' }))
    await expect(document.documentElement).toHaveAttribute('data-theme', theme)
    await expect(composer.getByRole('radio', { name: 'Update' })).toBeChecked()
    await expect(await composer.findByRole('button', { name: new RegExp(health) })).toBeVisible()
  },
})
export const ProjectUpdateHealthOnTrackLight = healthAt('On track', 'light')
export const ProjectUpdateHealthAtRiskLight = healthAt('At risk', 'light')
export const ProjectUpdateHealthOffTrackLight = healthAt('Off track', 'light')
export const ProjectUpdateHealthOnTrackDark = healthAt('On track', 'dark')
export const ProjectUpdateHealthAtRiskDark = healthAt('At risk', 'dark')
export const ProjectUpdateHealthOffTrackDark = healthAt('Off track', 'dark')

export const ProjectActivityLayout: Story = { ...page('/project/q1-launch?tab=activity'), name: 'Project activity layout' }

export const ProjectActivityPage: Story = {
  ...page('/project/q1-launch?tab=activity', { setup: () => update(s => ({
    updates: s.updates.map(u => u.id === 'u-1' ? { ...u, who: s.session.me } : u),
  })) }),
  name: 'Project activity page',
  play: async ({ canvasElement }) => {
    const open = async () => {
      await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Update options' }))
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit update…' }))
      return within(await screen.findByRole('dialog', { name: 'Edit update' }))
    }
    const dialog = await open()
    const text = dialog.getByRole('textbox', { name: 'Update text' })
    await userEvent.clear(text)
    await userEvent.type(text, 'The brief is final. We will send it on Friday.')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit update' })).toBeNull())
    await expect((await open()).getByRole('textbox', { name: 'Update text' })).toHaveValue('The brief is final. We will send it on Friday.')
  },
}

export const ProjectUpdateEmptyDraft: Story = {
  ...page('/project/q1-launch?tab=activity', { setup: () => update(s => ({ drafts: { ...s.drafts, 'q1-launch': { health: 'At risk', by: null, author: 'me', lines: [], links: [] } } })) }),
  name: 'Project update, a saved draft with no lines opens with one empty line',
  play: async ({ canvasElement }) => {
    const composer = within(await within(canvasElement).findByRole('region', { name: 'New update' }))
    await expect(composer.getByRole('radio', { name: 'Update' })).toBeChecked()
    await expect(composer.getAllByRole('textbox', { name: 'Update line' })).toHaveLength(1)
    await expect(composer.getByRole('textbox', { name: 'Update line' })).toHaveTextContent('')
  },
}

export const ProjectCommentKept: Story = {
  ...page('/project/q1-launch?tab=activity', { setup: () => {
    drafted('On track')()
    update(s => ({ composerDrafts: { ...s.composerDrafts, 'activity:comment:project:q1-launch': 'Can the launch wait until Monday?' } }))
  } }),
  name: 'Project activity, an unfinished comment is kept beside an unfinished update',
  play: async ({ canvasElement }) => {
    const composer = within(await within(canvasElement).findByRole('region', { name: 'New update' }))
    await userEvent.click(composer.getByRole('radio', { name: 'Comment (draft)' }))
    const comment = within(await within(canvasElement).findByRole('region', { name: 'New comment' }))
    await expect(comment.getByRole('textbox', { name: 'Comment' })).toHaveValue('Can the launch wait until Monday?')
    await expect(comment.getByRole('radio', { name: 'Update (draft)' })).toBeVisible()
  },
}

export const ProjectUpdateComposing: Story = {
  ...page('/project/q1-launch?tab=activity', { setup: drafted('On track') }),
  name: 'Project update, Enter ends a composed word and only then starts a line',
  play: async ({ canvasElement }) => {
    const composer = within(await within(canvasElement).findByRole('region', { name: 'New update' }))
    const lines = () => composer.getAllByRole('textbox', { name: 'Update line' })
    lines()[0]!.focus()
    fireEvent.keyDown(lines()[0]!, { key: 'Enter', isComposing: true })
    fireEvent.keyDown(lines()[0]!, { key: 'Enter', keyCode: 229 })
    await expect(lines()).toHaveLength(1)
    fireEvent.keyDown(lines()[0]!, { key: 'Enter' })
    await waitFor(() => expect(lines()).toHaveLength(2))
  },
}

const ACTIVITY_PAGE = 'pages--project-activity-layout'
const sideways = (doc: Document) => {
  const body = doc.querySelector('.panel-body')!
  const edge = body.getBoundingClientRect().right + 1
  const past = [...body.querySelectorAll('*')].filter(el => el.getBoundingClientRect().right > edge && el.getClientRects().length)
  const outer = past.filter(el => !past.includes(el.parentElement!))
  return { wide: body.scrollWidth - body.clientWidth, past: outer.map(el => el.tagName.toLowerCase() + '.' + [...el.classList].join('.') + ' ' + Math.round(el.getBoundingClientRect().right)) }
}
const activityAt = (width: number): Story => ({
  ...inFrame(ACTIVITY_PAGE, width, 'Project activity at ' + width + 'px'),
  name: 'Project activity at ' + width + 'px fits the width in Update and Comment',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, ACTIVITY_PAGE, (found: Document) => !!found.querySelector('.ws-composer footer'))
    const c = within(doc.body)
    await waitFor(() => expect(c.getByRole('radio', { name: 'Update' })).toBeChecked())
    await expect(sideways(doc).past.join(' | '), 'Update').toBe('')
    await expect(sideways(doc).wide, 'Update').toBe(0)
    const value = doc.querySelector('.ws-since b')!
    await expect(value.getBoundingClientRect().height, 'the progress value stays on one line').toBeLessThanOrEqual(parseFloat(doc.defaultView!.getComputedStyle(value).lineHeight) + 1)
    const foot = within(doc.querySelector<HTMLElement>('.ws-composer > footer')!)
    const actions = ['Write with Legan', 'Discard draft', 'Link an issue or document', 'Post update'].map(name => foot.getByRole('button', { name }))
    await expect([...doc.querySelectorAll('.ws-composer > footer button')], 'tab order').toEqual(actions)
    const tops = actions.slice(1).map(b => Math.round(b.getBoundingClientRect().top))
    await expect(Math.max(...tops) - Math.min(...tops), 'discard, link and post share one line: ' + tops.join(', ')).toBeLessThanOrEqual(1)
    await userEvent.click(c.getByRole('radio', { name: 'Comment' }))
    await c.findByRole('textbox', { name: 'Comment' })
    await expect(sideways(doc).past.join(' | '), 'Comment').toBe('')
    await expect(sideways(doc).wide, 'Comment').toBe(0)
    const send = within(doc.querySelector<HTMLElement>('.ws-composer > footer')!).getByRole('button', { name: 'Comment' })
    await expect(Math.round(doc.querySelector('.ws-composer')!.getBoundingClientRect().right - send.getBoundingClientRect().right), 'Comment sits at the right of the composer').toBeLessThanOrEqual(16)
  },
})
export const ProjectActivityAt320 = activityAt(320)
export const ProjectActivityAt390 = activityAt(390)

const updateComposer = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('region', { name: 'New update' }))
const askedToDiscard = async (canvasElement: HTMLElement) => {
  const composer = await updateComposer(canvasElement)
  await userEvent.click(composer.getByRole('button', { name: 'Discard draft' }))
  const question = within(await screen.findByRole('alertdialog', { name: 'Discard this draft?' }))
  await waitFor(() => expect(question.getByText('This can’t be undone.')).toBeVisible())
  await waitFor(() => expect(question.getByRole('button', { name: 'Cancel' })).toHaveFocus())
  return { composer, question }
}
const noDraftQuestion = () => waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())

export const ProjectUpdateDiscard: Story = {
  ...page('/project/q1-launch?tab=activity', { setup: drafted('On track') }),
  name: 'Project update, discarding a draft asks and then empties it',
  play: async ({ canvasElement }) => {
    const { composer, question } = await askedToDiscard(canvasElement)
    await userEvent.click(question.getByRole('button', { name: 'Discard draft' }))
    await noDraftQuestion()
    await expect(getState().drafts['q1-launch']).toBeUndefined()
    await expect(composer.getByRole('textbox', { name: 'Update line' })).toHaveTextContent('')
    await waitFor(() => expect(composer.getByRole('textbox', { name: 'Update line' })).toHaveFocus())
    update(s => ({ drafts: { ...s.drafts, 'q1-launch': { health: 'At risk', by: null, author: 'me', lines: [''], links: [] } } }))
    await userEvent.click(await composer.findByRole('button', { name: 'Discard draft' }))
    await waitFor(() => expect(getState().drafts['q1-launch']).toBeUndefined())
    await expect(screen.queryByRole('alertdialog'), 'an empty update is discarded without a question').toBeNull()
  },
}

export const ProjectUpdateDiscardCanceled: Story = {
  ...page('/project/q1-launch?tab=activity', { setup: drafted('On track') }),
  name: 'Project update, a canceled discard keeps the draft and posting never asks',
  play: async ({ canvasElement }) => {
    const { composer, question } = await askedToDiscard(canvasElement)
    await userEvent.click(question.getByRole('button', { name: 'Cancel' }))
    await noDraftQuestion()
    await expect(composer.getByRole('textbox', { name: 'Update line' })).toHaveTextContent('Weekly check-in.')
    await expect(getState().drafts['q1-launch']).toBeDefined()
    await waitFor(() => expect(composer.getByRole('button', { name: 'Discard draft' })).toHaveFocus())
    await userEvent.click(composer.getByRole('button', { name: 'Post update' }))
    await waitFor(() => expect(getState().drafts['q1-launch']).toBeUndefined())
    await expect(screen.queryByRole('alertdialog'), 'posting never asks').toBeNull()
    await expect(getState().updates.some(u => u.target === 'q1-launch' && u.lines.includes('Weekly check-in.'))).toBe(true)
  },
}

export const ProjectUpdateDiscardAsks: Story = {
  ...page('/project/q1-launch?tab=activity', { setup: drafted('On track') }),
  name: 'Project update, the question before a draft is discarded',
  play: async ({ canvasElement }) => { await askedToDiscard(canvasElement) },
}
