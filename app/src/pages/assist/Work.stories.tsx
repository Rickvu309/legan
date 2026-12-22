import type { Meta, StoryObj } from '@storybook/react-vite'
import type { AgentSession, Project, SessionActivity, SessionRun } from '../../../../shared/index.ts'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../lib/store.ts'
import type { AppState } from '../../lib/store.ts'
import { getRoute, navigate } from '../../lib/router.ts'
import { startWork } from './sessions.ts'
import { actions } from '../../shell/actions.ts'
import { page, pageParameters } from '../StoryPage.tsx'
import { settled } from '../../design-system/testing/motion.ts'

export default {
  title: 'Pages/Work',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj
type Frame = { transform?: string; clipPath?: string }
type Call = { el: Element; frames: Frame[]; options: KeyframeAnimationOptions }
const project = (fields: Partial<Project>) => fields as Project

export const Work: Story = { ...page('/workbench'), name: 'New chat' }
export const WorkSession: Story = {
  ...page('/workbench', { setup: () => '/workbench/' + startWork({ issue: 'ADV-84' }) }),
  name: 'Work session',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Session details' }))
    const pane = within(await c.findByRole('complementary', { name: 'Session details' }))
    await userEvent.click(pane.getByRole('tab', { name: 'Details' }))
    const details = within(pane.getByRole('tabpanel'))
    await waitFor(() => expect(details.getByText('Done')).toBeVisible(), { timeout: 15000 })
    await expect(details.getByRole('button', { name: /^draft\.md/ })).toBeVisible()
  },
}
export const AgentProfile: Story = { ...page('/agent'), name: 'Agent profile' }
export const Automations: Story = page('/automations')
export const AutomationDetail: Story = { ...page('/automation/weekly-launch-digest'), name: 'Automation detail' }

const sidebar = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('navigation', { name: 'Chats' }))
const doneHead = (canvasElement: HTMLElement) => within(within(canvasElement).getByRole('region', { name: 'Done' })).getByRole('button', { name: /^Done\b/ })

export const WorkMarkDoneUndo: Story = {
  ...page('/workbench/email'),
  name: 'Work, Mark as done offers Undo',
  play: async ({ canvasElement }) => {
    const nav = await sidebar(canvasElement)
    const row = (await nav.findByRole('link', { name: /^Tax alert readiness check/ })).closest<HTMLElement>('.wsess-item')!
    await userEvent.hover(row)
    await userEvent.click(within(row).getByRole('button', { name: 'Mark as done' }))
    await waitFor(() => expect(getState().runs.find(r => r.id === 'run-q1-check')!.doneAt).toBeTruthy())
    await waitFor(() => expect(screen.getByText('Marked as done')).toBeVisible())
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(getState().runs.find(r => r.id === 'run-q1-check')!.doneAt).toBeNull())
    await waitFor(async () => expect(await nav.findByRole('link', { name: /^Tax alert readiness check/ })).toBeVisible())
  },
}

export const WorkDoneVisit: Story = {
  ...page('/workbench/nda', { setup: () => update(s => ({ workView: { ...s.workView, doneOpen: false } })) }),
  name: 'Work, a done chat opens Done for that visit only',
  play: async ({ canvasElement }) => {
    await sidebar(canvasElement)
    await waitFor(() => expect(doneHead(canvasElement)).toHaveAttribute('aria-expanded', 'true'))
    navigate('/workbench/run-q1-check')
    await waitFor(() => expect(doneHead(canvasElement)).toHaveAttribute('aria-expanded', 'false'))
    navigate('/workbench/nda')
    await waitFor(() => expect(doneHead(canvasElement)).toHaveAttribute('aria-expanded', 'true'))
    navigate('/workbench/email')
    await waitFor(() => expect(doneHead(canvasElement)).toHaveAttribute('aria-expanded', 'false'))
    await expect(getState().workView.doneOpen).toBe(false)
  },
}

export const WorkSending: Story = {
  ...page('/workbench/ses-sending', {
    setup: () => update(s => ({ pendingWork: { ...s.pendingWork, 'ses-sending': { input: { title: 'Count the weekly stock', message: 'Count the weekly stock' }, at: new Date().toISOString() } } })),
  }),
  name: 'Work, a start that is still sending has its row',
  play: async ({ canvasElement }) => {
    const nav = await sidebar(canvasElement)
    const row = (await nav.findByRole('link', { name: /^Count the weekly stock/ })).closest<HTMLElement>('.wsess-item')!
    await expect(row).toHaveTextContent('Sending…')
    await expect(within(row).queryByRole('button', { name: 'Mark as done' })).toBeNull()
  },
}

export const WorkSameNameProjects: Story = {
  ...page('/workbench/email', {
    setup: () => update(s => ({
      projects: [...s.projects, project({ id: 'q1-launch-fin', name: 'Tax alert', team: 'fin', status: 'active' })],
      agentSessions: s.agentSessions.map(x => x.id === 'recipients' ? { ...x, project: 'q1-launch-fin' } : x),
    })),
  }),
  name: 'Work, two projects with the same name show their team',
  play: async ({ canvasElement }) => {
    const nav = await sidebar(canvasElement)
    await expect(await nav.findByRole('group', { name: 'Tax alert, ADV' })).toHaveTextContent('ADV')
    await expect(nav.getByRole('group', { name: 'Tax alert, FIN' })).toHaveTextContent('FIN')
  },
}

const BARE: Record<string, string> = { recipients: 'dd-1', brief: 'dd-2' }
export const WorkSameNameBareProjects: Story = {
  ...page('/workbench/email', {
    setup: () => update(s => ({
      projects: [...s.projects, ...['dd-1', 'dd-2'].map(id => project({ id, name: 'Due diligence', status: 'active', description: '', files: [] }))],
      agentSessions: s.agentSessions.map(x => BARE[x.id] ? { ...x, project: BARE[x.id]! } : x),
    })),
  }),
  name: 'Work, two same-name projects with no team or date get a number in the name',
  play: async ({ canvasElement }) => {
    const nav = await sidebar(canvasElement)
    const second = await nav.findByRole('group', { name: 'Due diligence (2)' })
    await expect(second.querySelector('.wsess-group-label')).toHaveTextContent(/^Due diligence$/)
    await expect(second.querySelector('.wsess-group-suffix')).toHaveTextContent('(2)')
    await expect(second.querySelector('.wsess-group-hint')).toBeNull()
    await expect(nav.getByRole('group', { name: 'Due diligence' })).toBeVisible()
  },
}

const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
const numbers = (text: string) => text.match(/\d*\.?\d+/g)!.map(Number)
const ms = (text: string) => parseFloat(text) * (text.endsWith('ms') ? 1 : 1000)
export const WorkReorderGlides: Story = {
  ...page('/workbench/email', {
    setup: () => update(s => ({
      projects: [...s.projects, project({ id: 'launch-notes', name: 'Launch notes', team: 'mkt', status: 'active' })],
      agentSessions: s.agentSessions.map(x => x.id === 'brief' ? { ...x, project: 'launch-notes' } : x),
    })),
  }),
  name: 'Work, a group that moves to the top glides there',
  play: async ({ canvasElement }) => {
    const nav = await sidebar(canvasElement)
    const notes = await nav.findByRole('group', { name: 'Launch notes' })
    await expect(nav.getAllByRole('group')[0]).not.toBe(notes)
    const row = within(notes).getByRole('link', { name: /^Tighten the tax alert brief/ }).closest<HTMLElement>('.wsess-item')!
    const calls: Call[] = []
    const animate = Element.prototype.animate
    Element.prototype.animate = function (this: Element, frames: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions) { calls.push({ el: this, frames: frames as Frame[], options: options as KeyframeAnimationOptions }); return animate.call(this, frames, options) }
    try {
      const at = new Date().toISOString()
      update(s => ({
        agentSessions: s.agentSessions.map(x => x.id === 'brief' ? { ...x, activities: [...x.activities, { id: 'brief-new', runId: x.runs[0]!.id, at, type: 'prompt', body: 'Keep it to one page.' }] } : x),
      }))
      await waitFor(() => expect(nav.getAllByRole('group')[0]).toBe(notes))
    } finally {
      Element.prototype.animate = animate
    }
    for (const el of [notes.querySelector('.wsess-group-row')!, row]) {
      const shifts = calls.filter(c => c.el === el && c.frames.some(f => f.transform))
      await expect(shifts.length, el.className + ' shifted ' + shifts.length + ' times').toBe(1)
      await expect(shifts[0]!.options.duration).toBe(ms(token('--duration-shift')))
      await expect(numbers(shifts[0]!.options.easing!)).toEqual(numbers(token('--ease-list-shift')))
    }
    const list = canvasElement.querySelector<HTMLElement>('.as-sessions')!
    const active = list.querySelector('.wsess-item.active')!
    await expect(active).toBeTruthy()
    const others = [...list.querySelectorAll('.wsess-item')].filter(el => el !== active)
    for (const el of others) await expect(Number(getComputedStyle(active).zIndex)).toBeGreaterThan(Number(getComputedStyle(el).zIndex) || 0)
  },
}

export const WorkPinnedRow: Story = {
  ...page('/workbench/email', {
    setup: () => update(s => ({ agentSessions: s.agentSessions.map(x => x.id === 'recipients' ? { ...x, pinned: true } : x) })),
  }),
  name: 'Work, a pinned chat shows its pin and says Pinned',
  play: async ({ canvasElement }) => {
    const nav = await sidebar(canvasElement)
    const link = await nav.findByRole('link', { name: /^Check the 248 active recipients.*Pinned/ })
    await expect(link.closest('.wsess-item')!.querySelector('.wsess-item-pin')).toBeTruthy()
    const other = nav.getByRole('link', { name: /^Tighten the tax alert brief/ })
    await expect(other.closest('.wsess-item')!.querySelector('.wsess-item-pin')).toBeNull()
    await expect(other).not.toHaveAccessibleName(/Pinned/)
  },
}

export const WorkFoldCounts: Story = {
  ...page('/workbench/email'),
  name: 'Work, the Done fold says how many chats it holds',
  play: async ({ canvasElement }) => {
    await sidebar(canvasElement)
    const done = within(canvasElement).getByRole('region', { name: 'Done' })
    const real = done.querySelectorAll('.wsess-item:not(.faded) .wsess-item-link').length
    await expect(real).toBeGreaterThan(0)
    const head = doneHead(canvasElement)
    await expect(head.getAttribute('aria-expanded')).toBe('true')
    await expect(within(done).getByRole('button', { name: new RegExp('^Done ?, ' + real + '$') })).toBe(head)
    await expect(head.querySelector('.wsess-fold-count')).toHaveTextContent(String(real))
  },
}

export const WorkDoneChildStaysUnderParent: Story = {
  ...page('/workbench/email'),
  name: 'Work, a done child of an open chat stays under it, with no copy in Done',
  play: async ({ canvasElement }) => {
    const nav = await sidebar(canvasElement)
    const parent = nav.getByRole('link', { name: /^Draft the client tax alert/ })
    const child = nav.getByRole('link', { name: /^Write three subject lines/ })
    await expect(parent.compareDocumentPosition(child) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await expect(child.closest('.wsess-tree')).toBe(parent.closest('.wsess-tree'))
    await expect(child.closest('.wsess-item')!.querySelector('.wsess-item-lead > .wsess-done')).not.toBeNull()
    await expect(child).toHaveAccessibleName(/, Done\b/)
    await expect(parent.closest('.wsess-item')!.querySelector('.wsess-item-lead > .wsess-done')).toBeNull()
    const done = within(canvasElement).getByRole('region', { name: 'Done' })
    await expect(done.querySelector('.wsess-item.faded')).toBeNull()
    await expect(within(done).queryByText('Draft the client tax alert')).toBeNull()
  },
}

const endedAs = (id: string, title: string, change: (run: SessionRun, ask: SessionActivity) => Partial<AgentSession>) => (s: AppState): AgentSession => {
  const email = s.agentSessions.find(x => x.id === 'email')!
  const run: SessionRun = { ...email.runs.at(-1)!, id: id + '-r' }
  const ask: SessionActivity = { id: id + '-ask', runId: run.id, at: run.startedAt, type: 'prompt', body: title }
  return { ...email, id, title, parent: null, project: null, doneAt: null, pinned: false, ...change(run, ask) }
}
const BROKEN: [string, string, Parameters<typeof endedAs>[2]][] = [
  ['ended-failed', 'Rebuild the settings page', (run, ask) => ({ runs: [run], activities: [ask, { id: 'f-end', runId: run.id, at: run.endedAt!, type: 'error', body: 'The settings page could not be built.' }] })],
  ['ended-lost', 'Sort the vendor invoices', (run, ask) => ({ runs: [{ ...run, state: 'lost' }], activities: [ask] })],
  ['ended-cut', 'Check the renewal dates', (run, ask) => ({ runs: [{ ...run, interrupted: true }], activities: [ask, { id: 'c-end', runId: run.id, at: run.endedAt!, type: 'response', body: 'Part of it.', signal: 'stop' }] })],
]

export const WorkNoCheckOnBrokenRuns: Story = {
  ...page('/workbench/ended-failed', { setup: () => update(s => ({ agentSessions: [...s.agentSessions, ...BROKEN.map(([id, title, change]) => endedAs(id, title, change)(s))] })) }),
  name: 'Work, a failed, lost or interrupted row shows no check; Mark as done stays in its menu',
  play: async ({ canvasElement }) => {
    const nav = await sidebar(canvasElement)
    for (const [id, title] of BROKEN) {
      navigate('/workbench/' + id)
      const link = await nav.findByRole('link', { name: new RegExp('^' + title) })
      await waitFor(() => expect(link).toHaveAttribute('aria-current', 'page'))
      const row = link.closest<HTMLElement>('.wsess-item')!
      await userEvent.hover(row)
      await expect(within(row).queryByRole('button', { name: 'Mark as done' })).toBeNull()
      await userEvent.pointer({ keys: '[MouseRight]', target: link })
      const menu = await screen.findByRole('menu')
      await waitFor(() => expect(within(menu).getByRole('menuitem', { name: /Mark as done/ })).toBeVisible())
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    }
    const fine = (await nav.findByRole('link', { name: /^Tax alert readiness check/ })).closest<HTMLElement>('.wsess-item')!
    await userEvent.hover(fine)
    await expect(within(fine).getByRole('button', { name: 'Mark as done' })).toBeInTheDocument()
  },
}

export const WorkEndedRunsShowEndedMarks: Story = {
  ...page('/workbench/email', { setup: () => update(s => ({ agentSessions: [...s.agentSessions, ...BROKEN.map(([id, title, change]) => endedAs(id, title, change)(s))] })) }),
  name: 'Work, a failed, lost or interrupted row shows an ended mark, never a dashed or turning one',
  play: async ({ canvasElement }) => {
    const nav = await sidebar(canvasElement)
    const markOf = async (title: string) => (await nav.findByRole('link', { name: new RegExp('^' + title) })).closest('.wsess-item')!.querySelector('.wsess-item-lead')!.firstElementChild!
    const ended = { 'Rebuild the settings page': 'wsess-dot is-failed', 'Sort the vendor invoices': 'wsess-dot is-failed', 'Check the renewal dates': 'wsess-item-kind' }
    for (const [title, mark] of Object.entries(ended)) {
      const shown = await markOf(title)
      await expect(shown.getAttribute('class')!.replace(' fade-in', '')).toBe(mark)
      await expect(shown.getAnimations({ subtree: true })).toEqual([])
    }
    await expect(nav.getByRole('link', { name: /^Sort the vendor invoices/ })).toHaveAccessibleName(/Lost contact/)
    await expect(nav.getByRole('link', { name: /^Rebuild the settings page/ })).toHaveAccessibleName(/Failed/)
    await expect(canvasElement.querySelector('.wsess-lost')).toBeNull()
    await expect((await markOf('Check the 248 active recipients')).getAttribute('class')).toMatch(/wsess-spinner/)
  },
}

export const WorkNoCollapseTip: Story = {
  ...page('/workbench/email'),
  name: 'Work, a long run brings no tip; Display options holds Collapse running work',
  play: async ({ canvasElement }) => {
    const nav = await sidebar(canvasElement)
    await expect(nav.getByRole('link', { name: /^Check the 248 active recipients/ })).toHaveAccessibleName(/Working/)
    await new Promise(done => setTimeout(done, 3600))
    const c = within(canvasElement)
    await expect(c.queryByRole('region', { name: 'Collapse running work' })).toBeNull()
    await expect(c.queryByRole('button', { name: 'Turn on' })).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Display options' }))
    const options = within(await screen.findByRole('dialog', { name: 'Display options' }))
    await expect(options.getByRole('switch', { name: 'Collapse running work' })).toHaveAttribute('aria-checked', 'false')
    await expect(options.queryByRole('switch', { name: 'Show suggestions' })).toBeNull()
    await userEvent.click(options.getByRole('switch', { name: 'Collapse running work' }))
    await waitFor(() => expect(c.getByRole('region', { name: 'Running' })).toBeInTheDocument())
  },
}

export const WorkRunningFoldCount: Story = {
  ...page('/workbench/email', { setup: () => update(s => ({ workView: { ...s.workView, collapseRunning: true } })) }),
  name: 'Work, the Running fold says how many chats are running',
  play: async ({ canvasElement }) => {
    await sidebar(canvasElement)
    const running = within(canvasElement).getByRole('region', { name: 'Running' })
    const head = within(running).getByRole('button', { name: /^Running\b/ })
    await userEvent.click(head)
    const real = running.querySelectorAll('.wsess-item:not(.faded) .wsess-item-link').length
    await expect(real).toBeGreaterThan(0)
    await expect(within(running).getByRole('button', { name: new RegExp('^Running ?, ' + real + '$') })).toBe(head)
  },
}

const MANY = Array.from({ length: 30 }, (_, i) => 'older-' + i)
export const WorkNewChatInView: Story = {
  ...page('/workbench/email', {
    setup: () => update(s => {
      const email = s.agentSessions.find(x => x.id === 'email')!
      const old = new Date(Date.parse(email.createdAt) - 86400000).toISOString()
      return { agentSessions: [...s.agentSessions, ...MANY.map((id, i) => ({ ...email, id, title: 'Older chat ' + (i + 1), project: null, parent: null, doneAt: null, createdAt: old, activities: [], runs: [] }))] }
    }),
  }),
  name: 'Work, a new chat started with the list scrolled down shows its row clear of the edge fade',
  play: async ({ canvasElement }) => {
    const nav = await sidebar(canvasElement)
    await nav.findByRole('link', { name: /^Older chat 30\b/ })
    const list = canvasElement.querySelector<HTMLElement>('.as-sessions')!
    await expect(list.scrollHeight).toBeGreaterThan(list.clientHeight)
    list.scrollTop = list.scrollHeight
    await waitFor(() => expect(list.scrollTop).toBeGreaterThan(0))
    const id = startWork({ prompt: 'Count the weekly stock', project: 'q1-launch' })
    navigate('/workbench/' + id)
    const row = (await nav.findByRole('link', { name: /^Count the weekly stock/ })).closest<HTMLElement>('.wsess-item')!
    const fade = (side: string) => parseFloat(getComputedStyle(list, side).height)
    await expect(fade('::after')).toBeGreaterThan(0)
    await waitFor(() => {
      const box = row.getBoundingClientRect(), view = list.getBoundingClientRect()
      expect(box.top).toBeGreaterThanOrEqual(view.top + fade('::before') - 1)
      expect(box.bottom).toBeLessThanOrEqual(view.bottom - fade('::after') + 1)
    })
    list.scrollTop = 0
    const last = [...list.querySelectorAll('.wsess-item:not(.faded) .wsess-item-link')].at(-1)!
    await expect(last.getBoundingClientRect().top).toBeGreaterThan(list.getBoundingClientRect().bottom)
    navigate('/workbench/' + last.getAttribute('href')!.split('/workbench/')[1])
    await waitFor(() => {
      const box = last.closest('.wsess-item')!.getBoundingClientRect(), view = list.getBoundingClientRect()
      expect(box.bottom).toBeLessThanOrEqual(view.bottom - fade('::after') + 1)
      expect(box.top).toBeGreaterThanOrEqual(view.top)
    })
    navigate('/workbench/email')
    await waitFor(() => expect(within(canvasElement).getByText('Revision 2 is ready for Lan’s review.')).toBeVisible())
    const moving = canvasElement.ownerDocument.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity)
    await Promise.all(moving.map(a => a.finished.catch(() => {})))
  },
}

const LONG = 'Q1 coffee shop review for the northern region partners'
export const WorkLongTwinKeepsNumber: Story = {
  ...page('/workbench/email', {
    setup: () => update(s => ({
      projects: [...s.projects, ...['long-1', 'long-2'].map(id => project({ id, name: LONG, status: 'active' }))],
      agentSessions: s.agentSessions.map(x => ({ recipients: 'long-1', brief: 'long-2' } as Record<string, string>)[x.id] ? { ...x, project: ({ recipients: 'long-1', brief: 'long-2' } as Record<string, string>)[x.id]! } : x),
    })),
  }),
  name: 'Work, a long twin name shortens but keeps its number whole',
  play: async ({ canvasElement }) => {
    const nav = await sidebar(canvasElement)
    const group = await nav.findByRole('group', { name: LONG + ' (2)' })
    const head = group.querySelector<HTMLElement>('.wsess-group-head')!
    const label = head.querySelector('.wsess-group-label')!
    await expect(label.scrollWidth).toBeGreaterThan(label.clientWidth)
    const suffix = within(head).getByText('(2)', { exact: false })
    await expect(suffix).toBeVisible()
    const box = suffix.getBoundingClientRect(), edge = head.getBoundingClientRect()
    await expect(box.left).toBeGreaterThanOrEqual(edge.left)
    await expect(box.right).toBeLessThanOrEqual(edge.right)
    await expect(suffix.scrollWidth).toBeLessThanOrEqual(suffix.clientWidth + 1)
    await expect(within(group).getByRole('button', { name: new RegExp('^' + LONG + '\\s\\(2\\)') })).toBe(head)
  },
}

export const WorkNewGroupArrives: Story = {
  ...page('/workbench/email'),
  name: 'Work, the first chat in a project brings its group in with the row motion',
  play: async ({ canvasElement }) => {
    const nav = await sidebar(canvasElement)
    await expect(nav.queryByRole('group', { name: 'Client tax briefing' })).toBeNull()
    const calls: Call[] = []
    const animate = Element.prototype.animate
    Element.prototype.animate = function (this: Element, frames: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions) { calls.push({ el: this, frames: frames as Frame[], options: options as KeyframeAnimationOptions }); return animate.call(this, frames, options) }
    try {
      const id = startWork({ prompt: 'Draft the webinar invite', project: 'q1-webinar' })
      navigate('/workbench/' + id)
      await nav.findByRole('group', { name: 'Client tax briefing' })
    } finally {
      Element.prototype.animate = animate
    }
    const group = nav.getByRole('group', { name: 'Client tax briefing' })
    const reveals = calls.filter(c => c.el === group && c.frames.some(f => f.clipPath))
    await expect(reveals).toHaveLength(1)
    await expect(reveals[0]!.options.duration).toBe(ms(token('--duration-shift')))
    await expect(numbers(reveals[0]!.options.easing!)).toEqual(numbers(token('--ease-list-shift')))
    const old = nav.getByRole('group', { name: 'Tax alert' })
    await expect(calls.filter(c => c.el === old && c.frames.some(f => f.clipPath))).toHaveLength(0)
    navigate('/workbench/email')
    await waitFor(() => expect(within(canvasElement).getByText('Revision 2 is ready for Lan’s review.')).toBeVisible())
    const moving = canvasElement.ownerDocument.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity)
    await Promise.all(moving.map(a => a.finished.catch(() => {})))
  },
}

export const WorkOpenGroupNoDoubleShift: Story = {
  ...page('/workbench/email'),
  name: 'Work, opening a group reveals its rows without a second shift',
  play: async ({ canvasElement }) => {
    const nav = await sidebar(canvasElement)
    const group = nav.getByRole('group', { name: 'Tax alert' })
    const head = within(group).getByRole('button', { name: /^Tax alert/ })
    await userEvent.click(head)
    await waitFor(() => expect(head).toHaveAttribute('aria-expanded', 'false'))
    await settled(canvasElement.ownerDocument)
    const calls: Omit<Call, 'options'>[] = []
    const animate = Element.prototype.animate
    Element.prototype.animate = function (this: Element, frames: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions) { calls.push({ el: this, frames: frames as Frame[] }); return animate.call(this, frames, options) }
    try {
      await userEvent.click(head)
      await waitFor(() => expect(head).toHaveAttribute('aria-expanded', 'true'))
      await settled(canvasElement.ownerDocument)
    } finally {
      Element.prototype.animate = animate
    }
    const rows = [...group.querySelectorAll('.wsess-item')]
    await expect(rows.length).toBeGreaterThan(0)
    const shifted = calls.filter(c => rows.includes(c.el) && c.frames.some(f => f.transform))
    await expect(shifted.map(c => c.el.textContent!.slice(0, 30))).toEqual([])
  },
}

export const WorkFindInPlace: Story = {
  ...page('/workbench/email'),
  name: 'Work, Find chat opens in place of the magnifier',
  play: async ({ canvasElement }) => {
    await sidebar(canvasElement)
    const head = within(canvasElement.querySelector<HTMLElement>('.as-work-head')!)
    const magnifier = head.getByRole('button', { name: /^Find chat/ })
    const right = magnifier.getBoundingClientRect().right
    await userEvent.click(magnifier)
    const field = head.getByRole('textbox', { name: 'Find chat' })
    await expect(field).toHaveFocus()
    await expect(head.getByText('Work')).toBeVisible()
    await expect(head.getByRole('button', { name: 'Display options' })).toBeVisible()
    await expect(head.queryByRole('button', { name: /^Find chat/ })).toBeNull()
    const box = field.closest<HTMLElement>('.as-find')!
    await expect(Math.abs(box.getBoundingClientRect().right - right)).toBeLessThanOrEqual(1)
    await userEvent.type(field, 'brief')
    await userEvent.click(within(box).getByRole('button', { name: /^Close find/ }))
    await expect(head.queryByRole('textbox', { name: 'Find chat' })).toBeNull()
    await expect(head.getByRole('button', { name: /^Find chat/ })).toBeVisible()
    await expect(head.getByRole('button', { name: 'Work options' })).toBeVisible()
  },
}

const noChats = () => update({ agentSessions: [], runs: [] })

export const WorkSidebarEmpty: Story = { ...page('/workbench', { setup: noChats }), name: 'Work sidebar empty' }

export const WorkSidebarEmptyOffersNewChat: Story = {
  ...page('/workbench/gone', { setup: noChats }),
  name: 'Work, an empty sidebar says what comes and offers New chat; find and archive keep their words',
  play: async ({ canvasElement }) => {
    const nav = await sidebar(canvasElement)
    await expect(await nav.findByText('No chats yet')).toBeVisible()
    await expect(nav.getByText('Chats you start with Legan show up here.')).toBeVisible()
    const start = nav.getByRole('button', { name: 'New chat' })
    await expect(getRoute().path).not.toBe('/workbench')
    await userEvent.click(start)
    await waitFor(() => expect(getRoute().path).toBe('/workbench'))
    await waitFor(() => expect(canvasElement.querySelector('.composer-input')).toHaveFocus())
    const head = within(canvasElement.querySelector<HTMLElement>('.as-work-head')!)
    await userEvent.click(head.getByRole('button', { name: /^Find chat/ }))
    await userEvent.type(head.getByRole('textbox', { name: 'Find chat' }), 'brief')
    await expect(await nav.findByText('No chats match “brief”')).toBeVisible()
    await expect(nav.queryByRole('button', { name: 'New chat' })).toBeNull()
    await userEvent.click(head.getByRole('button', { name: /^Close find/ }))
    await userEvent.click(head.getByRole('button', { name: 'Work options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Open archive/ }))
    const archive = within(await within(canvasElement).findByRole('navigation', { name: 'Archive' }))
    await expect(archive.getByText('Nothing archived')).toBeVisible()
    await expect(archive.queryByRole('button', { name: 'New chat' })).toBeNull()
  },
}

export const WorkSidebarEmptyNewChatAtHome: Story = {
  ...page('/workbench', { setup: noChats }),
  name: 'Work, New chat in an empty sidebar on Work home puts the cursor in the composer',
  play: async ({ canvasElement }) => {
    const nav = await sidebar(canvasElement)
    const start = await nav.findByRole('button', { name: 'New chat' })
    await userEvent.click(start)
    await expect(getRoute().path).toBe('/workbench')
    await waitFor(() => expect(canvasElement.querySelector('.composer-input')).toHaveFocus())
  },
}

const composer = (canvasElement: HTMLElement) => canvasElement.querySelector<HTMLTextAreaElement>('.composer-input')
const awayFromComposer = async (canvasElement: HTMLElement) => {
  await waitFor(() => expect(composer(canvasElement)).toBeTruthy())
  composer(canvasElement)!.blur()
  await expect(composer(canvasElement)).not.toHaveFocus()
}

export const WorkHeaderNewChatAtHome: Story = {
  ...page('/workbench'),
  name: 'Work, the header New chat on Work home puts the cursor in the composer',
  play: async ({ canvasElement }) => {
    await sidebar(canvasElement)
    await awayFromComposer(canvasElement)
    await userEvent.click(within(canvasElement.querySelector<HTMLElement>('.as-work-head')!).getByRole('button', { name: /^New chat/ }))
    await expect(getRoute().path).toBe('/workbench')
    await waitFor(() => expect(composer(canvasElement)).toHaveFocus())
  },
}

export const WorkNewChatKeyAtHome: Story = {
  ...page('/workbench'),
  name: 'Work, C on Work home puts the cursor in an untouched composer',
  play: async ({ canvasElement }) => {
    await sidebar(canvasElement)
    await awayFromComposer(canvasElement)
    const before = composer(canvasElement)!.value
    await userEvent.keyboard('c')
    await expect(getRoute().path).toBe('/workbench')
    await waitFor(() => expect(composer(canvasElement)).toHaveFocus())
    await expect(composer(canvasElement)!.value).toBe(before)
  },
}

export const WorkCommandNewChatAtHome: Story = {
  ...page('/workbench'),
  name: 'Work, New chat in Work from the command menu on Work home puts the cursor in the composer',
  play: async ({ canvasElement }) => {
    await sidebar(canvasElement)
    await awayFromComposer(canvasElement)
    actions.commandMenu?.()
    await userEvent.click(await screen.findByRole('option', { name: /New chat in Work/ }))
    await waitFor(() => expect(screen.queryByRole('option', { name: /New chat in Work/ })).toBeNull())
    await expect(getRoute().path).toBe('/workbench')
    await waitFor(() => expect(composer(canvasElement)).toHaveFocus())
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    await expect(composer(canvasElement)).toHaveFocus()
  },
}

export const WorkMissingChatNewChat: Story = {
  ...page('/workbench/gone'),
  name: 'Work, New chat on a missing chat opens Work home with the cursor in the composer',
  play: async ({ canvasElement }) => {
    await sidebar(canvasElement)
    const start = await within(canvasElement.querySelector<HTMLElement>('main.panel')!).findByRole('button', { name: 'New chat' })
    await userEvent.click(start)
    await expect(getRoute().path).toBe('/workbench')
    await waitFor(() => expect(composer(canvasElement)).toHaveFocus())
  },
}
