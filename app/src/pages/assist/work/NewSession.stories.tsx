import { scriptRuns } from '../replies.ts'
import { filesKey } from '../keptUploads.ts'
import { scriptFiles } from '../../../lib/uploads/testing/keptUploads.ts'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { Decorator, Meta, StoryObj } from '@storybook/react-vite'
import type { Computer, ComputerAgent, Doc, SourcePick } from '../../../../../shared/index.ts'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../../lib/store.ts'
import { getRoute, navigate } from '../../../lib/router.ts'
import { anyAgent, demoState } from '../../../lib/agent/computer.ts'
import { scriptWillRun } from '../workTarget.ts'
import { applyEvent, isLive, latestRun } from '../../../lib/agent/agentSession.ts'
import { stopWork } from '../sessions.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { api } from '../../../lib/remote/index.ts'
import { WorkFiles } from '../workFiles.tsx'
import '../assist.css'
import { saveDraft } from '../drafts.ts'
import { extrasOf, keepExtras } from '../keptExtras.ts'
import { settled } from '../../../design-system/testing/motion.ts'
import { holdAnswers } from '../chat.tsx'

export default {
  title: 'Pages/Work home',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj
type StoryFn = Parameters<Decorator>[0]
type Made = { el: Element; keyframes: Keyframe[]; timing: KeyframeAnimationOptions }

const whileWorking = () => {
  holdAnswers(true)
  return () => holdAnswers(false)
}

const home = async (canvasElement: HTMLElement) => {
  const c = within(canvasElement)
  await c.findByRole('radiogroup', { name: 'Mode' })
  return c
}

type Canvas = Awaited<ReturnType<typeof home>>

export const WorkHomeOffice: Story = {
  ...page('/work?home=office'),
  name: 'Work home, welcome',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('heading', { name: 'Welcome to Legan' })).toBeVisible()
    await expect(c.queryByRole('radiogroup', { name: 'Mode' })).toBeNull()
    await expect(c.queryByRole('navigation', { name: 'Chats' })).toBeNull()
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveAttribute('placeholder', 'What would you like to work on or ask about?')
    await expect(c.getByRole('button', { name: 'No computer' })).toBeVisible()
    await expect(c.getByRole('button', { name: 'Set up a computer' })).toBeVisible()
    await expect(c.getByRole('button', { name: /Create a new project/ })).toBeVisible()
    await expect(c.getByRole('button', { name: /Research a topic/ })).toBeVisible()
    await expect(c.getByRole('button', { name: /Set up new team/ })).toBeVisible()
    await expect(c.getByText('What’s new in Legan')).toBeVisible()
    await expect(c.getByText('One place to plan, draft, and send.')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Agent' })).toBeVisible()
    await expect(c.getByRole('button', { name: 'History' })).toBeVisible()
  },
}

export const WorkHomeCode: Story = {
  ...page('/work'),
  name: 'Work home, Code',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    await expect(c.getByRole('button', { name: 'Model: Claude Opus' })).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Model: Claude Opus' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Claude Sonnet' }))
    await expect(c.getByRole('button', { name: 'Model: Claude Sonnet' })).toBeVisible()
    const input = c.getByRole('textbox', { name: 'Message Legan' })
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveAttribute('placeholder', 'What should Legan work on?')
    await userEvent.type(input, 'Tidy the client notes{Enter}')
    await waitFor(() => expect(getState().agentSessions.find(s => s.title === 'Tidy the client notes')?.model).toBe('sonnet'))
    const { id } = getState().agentSessions.find(s => s.title === 'Tidy the client notes')!
    stopWork(id)
    await waitFor(() => expect(isLive(latestRun(getState().agentSessions.find(s => s.id === id)!))).toBe(false))
  },
}

const issueChip = (c: Canvas, name: string) => c.getByRole('button', { name: `Remove ${name}` }).closest('.reslink')!

export const WorkHomeIssue: Story = {
  ...page('/work'),
  name: 'Work home, link an issue from the add menu',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Add to chat' }))
    const search = await screen.findByRole('textbox', { name: 'Add to chat…' })
    const menu = within(screen.getByRole('menu', { name: 'Add to chat' }))
    await waitFor(() => expect(menu.getByText('Issues')).toBeVisible())
    await waitFor(() => expect(menu.getByText('Documents')).toBeVisible())
    await userEvent.type(search, 'briefing slides')
    await userEvent.click(menu.getByRole('menuitemcheckbox', { name: /^ADV-85 / }))
    await userEvent.keyboard('{Escape}')
    const chip = issueChip(c, 'ADV-85 Prepare the tax briefing slides')
    await expect(chip.closest('.composer-card')).toBeTruthy()
    await expect(getRoute().query['issue']).toBe('ADV-85')
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveAttribute('placeholder', 'Ask Legan about ADV-85…')
    await expect(c.getByRole('button', { name: 'Start chat' })).toBeDisabled()
    await userEvent.click(c.getByRole('button', { name: /^Project:/ }))
    const project = within(await screen.findByRole('menu', { name: 'Project' }))
    await waitFor(() => expect(project.getByText('ADV-85 sets the project.')).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await userEvent.click(c.getByRole('button', { name: 'Remove ADV-85 Prepare the tax briefing slides' }))
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveFocus())
    await expect(c.getByRole('button', { name: 'Project: none' })).toBeVisible()
    await expect(getRoute().query['issue']).toBeUndefined()
  },
}

export const WorkHomeIssueStart: Story = {
  ...page('/work?issue=ADV-84'),
  name: 'Work home, start and continue an issue',
  play: async ({ canvasElement }) => {
    let c = await home(canvasElement)
    await expect(issueChip(c, 'ADV-84 Clean up the client mailing list')).not.toHaveTextContent('Tax alert')
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveValue('')
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveAttribute('placeholder', 'Add instructions for ADV-84 (optional)')
    const start = c.getByRole('button', { name: 'Start coding' })
    await expect(start).toBeEnabled()
    await userEvent.click(start)
    await waitFor(() => expect(getState().agentSessions.find(s => s.issue === 'ADV-84')).toBeTruthy())
    const { id } = getState().agentSessions.find(s => s.issue === 'ADV-84')!
    await waitFor(() => expect(getRoute().path).toBe('/work/' + id))
    await expect(getState().issues.find(i => i.id === 'ADV-84')!.delegate).toBe('legan')
    stopWork(id)
    await waitFor(() => expect(isLive(latestRun(getState().agentSessions.find(s => s.id === id)!))).toBe(false))
    navigate('/work?issue=ADV-84')
    c = await home(canvasElement)
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toBeVisible()
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveAttribute('placeholder', 'Continue ADV-84 (optional instructions)')
    await userEvent.click(c.getByRole('button', { name: /^Model: .+, kept by ADV-84$/ }))
    await waitFor(() => expect(within(screen.getByRole('menu', { name: 'Model' })).getByText('ADV-84 keeps the model it started with.')).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await userEvent.click(c.getByRole('button', { name: 'Continue chat' }))
    await waitFor(() => expect(getRoute().path).toBe('/work/' + id))
    await expect(getState().agentSessions.filter(s => s.issue === 'ADV-84')).toHaveLength(1)
    stopWork(id)
    await waitFor(() => expect(isLive(latestRun(getState().agentSessions.find(s => s.id === id)!))).toBe(false))
  },
}

export const WorkHomeIssueKeyboard: Story = {
  ...page('/work?issue=ADV-84'),
  name: 'Work home, issue by keyboard',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    c.getByRole('button', { name: 'Add to chat' }).focus()
    await userEvent.keyboard('{Enter}')
    const search = await screen.findByRole('textbox', { name: 'Add to chat…' })
    const menu = within(screen.getByRole('menu', { name: 'Add to chat' }))
    await expect(menu.getByRole('menuitemcheckbox', { name: /^ADV-84 Clean up the client mailing list/ })).toHaveAttribute('aria-checked', 'true')
    await userEvent.type(search, 'zzqx')
    await expect(menu.queryAllByRole('menuitemcheckbox')).toEqual([])
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu', { name: 'Add to chat' })).toBeNull())
    c.getByRole('button', { name: 'Remove ADV-84 Clean up the client mailing list' }).focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveFocus())
    await expect(c.queryByRole('button', { name: /^Remove ADV-84/ })).toBeNull()
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveValue('')
  },
}

export const WorkHomeStartWithoutOpening: Story = {
  ...page('/work'),
  name: 'Work home, start without opening',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const input = c.getByRole('textbox', { name: 'Message Legan' })
    await userEvent.type(input, 'Summarize the client notes')
    await userEvent.keyboard('{Control>}{Shift>}{Enter}{/Shift}{/Control}')
    const started = await screen.findByText('Chat started')
    await expect(input).toHaveValue('')
    await expect(input).toHaveFocus()
    await expect(getRoute().path).toBe('/work')
    await userEvent.click(within(started.closest<HTMLElement>('.toast')!).getByRole('button', { name: 'Open' }))
    await waitFor(() => expect(getRoute().path).toMatch(/^\/work\/.+/))
    await settled(document)
    await expect(getComputedStyle(canvasElement.querySelector('.wsess-item-sub.fresh')!).opacity).toBe('1')
  },
}

export const WorkHomeModeByKeyboard: Story = {
  ...page('/work'),
  name: 'Work home, mode by keyboard',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    c.getByRole('radio', { name: 'Chat' }).focus()
    await userEvent.keyboard('{ArrowRight}')
    const code = c.getByRole('radio', { name: 'Code' })
    await expect(code).toBeChecked()
    await expect(code).toHaveFocus()
    await userEvent.click(c.getByRole('radio', { name: 'Chat' }))
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveFocus()
  },
}

export const WorkHomeStopKeepsFocus: Story = {
  ...page('/work'),
  name: 'Work home, stop keeps the reply focused',
  beforeEach: whileWorking,
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), 'Summarize the client notes{Enter}')
    const reply = await c.findByRole('textbox', { name: 'Reply' })
    await userEvent.click(reply)
    await userEvent.click(await c.findByRole('button', { name: 'Stop responding' }))
    await expect(reply).toHaveFocus()
    await userEvent.type(reply, 'And the dates')
    await userEvent.click(c.getByRole('button', { name: 'Send' }))
    await expect(reply).toHaveFocus()
    await userEvent.click(await c.findByRole('button', { name: 'Stop responding' }))
  },
}

const boxOf = (el: Element) => {
  const { x, y, width, height } = el.getBoundingClientRect()
  return { x, y, width, height }
}

export const WorkHomeFollowUpWhileWorking: Story = {
  ...page('/work'),
  name: 'Work home, follow-up while Legan works',
  beforeEach: whileWorking,
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), 'Summarize the client notes{Enter}')
    const reply = await c.findByRole('textbox', { name: 'Reply' })
    await c.findByRole('button', { name: 'Stop responding' })
    const pill = reply.closest('.as-reply')!
    await userEvent.type(reply, 'Use Risks')
    const before = boxOf(pill)
    await userEvent.keyboard('{Enter}')
    const line = await c.findByText('Legan is still working.')
    await waitFor(() => expect(line).toBeVisible())
    await expect(boxOf(pill)).toEqual(before)
    await expect(line.closest('[role=status]')).toHaveClass('as-reply-held')
    await expect(reply).toHaveValue('Use Risks')
    await expect(reply).toBeEnabled()
    await expect(reply).toHaveAccessibleDescription(/Legan is still working/)
    await userEvent.click(c.getByRole('button', { name: 'Stop Legan' }))
    await waitFor(() => expect(c.queryByText('Legan is still working.')).toBeNull())
    await expect(boxOf(pill)).toEqual(before)
    await expect(reply).toHaveFocus()
    await expect(reply).toHaveValue('Use Risks')
    await expect(c.getByRole('button', { name: 'Send' })).toBeEnabled()
  },
}

const recordAnimate = () => {
  const made: Made[] = []
  const animate = Element.prototype.animate
  Element.prototype.animate = function (this: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, timing?: number | KeyframeAnimationOptions) {
    const animation = animate.call(this, keyframes, timing)
    made.push({ el: this, keyframes: keyframes as Keyframe[], timing: timing as KeyframeAnimationOptions })
    return animation
  }
  return { made, restore: () => { Element.prototype.animate = animate } }
}

const withReducedMotion = async <T,>(run: () => Promise<T>) => {
  const matchMedia = window.matchMedia
  window.matchMedia = (query: string) => matchMedia.call(window, query.replace(/\(\s*prefers-reduced-motion:\s*reduce\s*\)/g, '(min-width: 0px)'))
  try {
    return await run()
  } finally {
    window.matchMedia = matchMedia
  }
}

const cssAnimations = (el: Element) => el.getAnimations().filter(a => (a as CSSAnimation).animationName)
const isTransform = (frames: object[]) => frames.some(frame => 'transform' in frame)

const sendFromHome = async (canvasElement: HTMLElement, prompt: string) => {
  const c = await home(canvasElement)
  await userEvent.click(c.getByRole('radio', { name: 'Code' }))
  const spy = recordAnimate()
  try {
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), prompt + '{Enter}')
    const reply = await c.findByRole('textbox', { name: 'Reply' })
    const bubble = await c.findByText(prompt, { selector: '.ses-prompt .as-bubble' })
    return { c, reply, bubble, made: spy.made.filter(m => m.el === bubble) }
  } finally {
    spy.restore()
  }
}

const stopSession = async (title: string) => {
  const { id } = getState().agentSessions.find(s => s.title === title)!
  stopWork(id)
  await waitFor(() => expect(isLive(latestRun(getState().agentSessions.find(s => s.id === id)!))).toBe(false))
  return id
}

export const WorkHomeSend: Story = {
  ...page('/work'),
  name: 'Work home, send',
  play: async ({ canvasElement }) => {
    const { c, reply, bubble, made } = await sendFromHome(canvasElement, 'Sort the filing checklist')
    await expect(made).toHaveLength(1)
    await expect(made[0]!.timing).toEqual({ duration: 250, easing: 'cubic-bezier(.165, .84, .44, 1)' })
    await expect(isTransform(made[0]!.keyframes)).toBe(true)
    await expect(made[0]!.keyframes.some(frame => 'opacity' in frame || 'scale' in frame)).toBe(false)
    await expect(cssAnimations(bubble)).toEqual([])
    await expect(cssAnimations(bubble.closest('.ses-prompt')!)).toEqual([])
    const title = canvasElement.querySelector('.as-sess-title')!
    await expect(getComputedStyle(title).animationName).toBe('fade')
    await expect(getComputedStyle(canvasElement.querySelector('.as-sess-name')!).animationName).toBe('none')
    await expect(title.getAnimations({ subtree: true }).filter(a => isTransform((a.effect as KeyframeEffect).getKeyframes()))).toEqual([])
    await expect(getComputedStyle(reply.closest('.as-sess-col.foot')!).animationName).toBe('fade')
    const circle = canvasElement.querySelector('.as-circle')!
    await expect(circle.getAnimations()).toEqual([])
    await expect(getComputedStyle(circle).animationName).toBe('none')
    await expect(reply).toHaveFocus()
    const id = await stopSession('Sort the filing checklist')
    navigate('/work')
    await home(canvasElement)
    const spy = recordAnimate()
    try {
      navigate('/work/' + id)
      const again = await c.findByText('Sort the filing checklist', { selector: '.ses-prompt .as-bubble' })
      await expect(spy.made.filter(m => m.el === again)).toEqual([])
      await expect(cssAnimations(again)).toEqual([])
      await expect(getComputedStyle(canvasElement.querySelector('.as-sess-title')!).animationName).toBe('none')
      await expect(getComputedStyle(canvasElement.querySelector('.as-sess-col.foot')!).animationName).toBe('none')
    } finally {
      spy.restore()
    }
  },
}
const REQUEST = 'Draft a one-page memo to the client about the new invoice terms, as a document.'
export const WorkHomeReadyToSend: Story = {
  ...page('/work', { setup: () => { saveDraft('work', REQUEST) } }),
  name: 'Work home, a request typed and ready to send',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveValue(REQUEST)
    await expect(c.getByRole('button', { name: 'Start chat' })).toBeEnabled()
  },
}

export const WorkHomeSendReducedMotion: Story = {
  ...page('/work'),
  name: 'Work home, send with reduced motion',
  play: async ({ canvasElement }) => withReducedMotion(async () => {
    const { reply, made } = await sendFromHome(canvasElement, 'Check the filing dates')
    await expect(made).toHaveLength(1)
    await expect(made[0]!.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }])
    await expect(made[0]!.timing.duration).toBe(150)
    await expect(getComputedStyle(canvasElement.querySelector('.as-sess-title')!).animationName).toBe('fade')
    await expect(reply).toHaveFocus()
    await stopSession('Check the filing dates')
  }),
}

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString()
const runningSession = () => {
  const run = 'run-story-running'
  update(s => ({
    agentSessions: [{
      id: 'story-running', issue: null, document: null, project: null, title: 'Rename the risks section', creator: s.session.me, createdAt: minutesAgo(3), seenAt: minutesAgo(1),
      agent: 'claude', sessionId: 'story-running', plan: null, folder: 'work-story-running',
      runs: [{ id: run, state: 'running', startedAt: minutesAgo(2), agent: 'claude', model: 'sonnet' }],
      activities: [
        { id: run + '-ask', runId: run, at: minutesAgo(2), type: 'prompt', body: 'Rename the risks section in the memo.' },
        { id: run + ':t1', runId: run, at: minutesAgo(2), type: 'thought', body: 'I’ll find the section title and the other memos that name it.' },
        { id: run + ':s1', runId: run, at: minutesAgo(1), type: 'action', action: { tool: 'Read', label: 'Read Land use certificate.pdf', detail: '', state: 'active' } },
      ],
    }, ...s.agentSessions],
  }))
  return '/work/story-running'
}

export const WorkSessionFollowUpWhileRunning: Story = {
  ...page('/work', { setup: runningSession }),
  name: 'Work session, follow-up while Legan works',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const reply = await c.findByRole('textbox', { name: 'Reply' })
    const pill = reply.closest('.as-reply')!
    await userEvent.type(reply, 'Use Risks')
    const before = boxOf(pill)
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(c.getByText('Legan is still working.')).toBeVisible())
    await expect(getComputedStyle(c.getByText('Legan is still working.')).animationName).toBe('fade')
    await expect(boxOf(pill)).toEqual(before)
    await expect(reply).toHaveValue('Use Risks')
    await expect(reply).toBeEnabled()
    await waitFor(() => expect(c.getByRole('button', { name: 'Stop Legan' })).toBeVisible())
  },
}

export const WorkSessionOpenNoSend: Story = {
  ...page('/work', { setup: runningSession }),
  name: 'Work session, opened with no recent send',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const bubble = await c.findByText('Rename the risks section in the memo.', { selector: '.ses-prompt .as-bubble' })
    await expect(bubble.getAnimations()).toEqual([])
    await expect(bubble.closest('.ses-prompt')!.getAnimations()).toEqual([])
    await expect(getComputedStyle(canvasElement.querySelector('.as-sess-title')!).animationName).toBe('none')
    await expect(getComputedStyle(canvasElement.querySelector('.as-sess-name')!).animationName).toBe('none')
    await expect(getComputedStyle(canvasElement.querySelector('.as-sess-col.foot')!).animationName).toBe('none')
    await expect(c.getByRole('textbox', { name: 'Reply' })).not.toHaveFocus()
  },
}

const pops = (el: Element) => el.getAnimations().filter(a => (a as CSSAnimation).animationName === 'as-pop').length

export const WorkSessionSendSwapPops: Story = {
  ...page('/work', { setup: runningSession }),
  name: 'Work session, send pops only when it swaps with Stop',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const stop = await c.findByRole('button', { name: 'Stop responding' })
    await expect(stop).toHaveClass('pressable')
    await expect(stop).not.toHaveClass('pop')
    await expect(pops(stop)).toBe(0)
    update(s => ({ agentSessions: s.agentSessions.map(x => x.id === 'story-running' ? applyEvent(x, 'run-story-running', { type: 'done', text: 'Renamed.' }, new Date().toISOString()) : x) }))
    const send = await c.findByRole('button', { name: 'Send' })
    await expect(send).toHaveClass('pressable')
    await expect(send).toHaveClass('pop')
    await expect(pops(send)).toBe(1)
  },
}

export const WorkHomeIssueBusy: Story = {
  ...page('/work?issue=ADV-84', {
    setup: () => update(s => ({ agentSessions: s.agentSessions.map(x => x.id === 'recipients' ? { ...x, issue: 'ADV-84' } : x) })),
  }),
  name: 'Work home, issue Legan is working on',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveAccessibleDescription('Legan is working on ADV-84. Open it to follow along.')
    await expect(c.getByRole('button', { name: 'Open chat' })).toHaveAccessibleDescription(/^Legan is working on ADV-84/)
    await expect(c.queryByText('Legan is working on ADV-84. Open it to follow along.', { ignore: '.sr-only' })).toBeNull()
    const input = c.getByRole('textbox', { name: 'Message Legan' })
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveAttribute('placeholder', 'Draft a follow-up for ADV-84')
    await userEvent.type(input, 'Use the March list too{Enter}')
    await waitFor(() => expect(getRoute().path).toBe('/work/recipients'))
    await waitFor(() => expect(within(canvasElement).getByDisplayValue('Use the March list too')).toBeVisible())
    await expect(getState().composerDrafts?.['work']).toBeUndefined()
  },
}

export const WorkHomeIssueBusyDraftKept: Story = {
  ...WorkHomeIssueBusy,
  name: 'Work home, a follow-up stays in New chat when the chat already has a draft',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    saveDraft('session:recipients', 'Ask Lan first')
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), 'Use the March list too')
    await userEvent.click(c.getByRole('button', { name: 'Open chat' }))
    await waitFor(() => expect(within(canvasElement).getByDisplayValue('Ask Lan first')).toBeVisible())
    await waitFor(() => expect(screen.getByText('This chat already has a draft, so your follow-up stays in New chat.')).toBeVisible())
    await expect(getState().composerDrafts?.['work']).toBe('Use the March list too')
  },
}

export const WorkHomeIssueBusyCutOffFile: Story = {
  ...WorkHomeIssueBusy,
  name: 'A file that didn’t finish uploading is still named in the chat a follow-up opens',
  beforeEach: () => {
    const pending = () => new Promise<never>(() => {})
    scriptRuns({ start: pending, stop: pending, answer: pending, rerun: pending })
    return () => scriptRuns(null)
  },
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    saveDraft('work:files:unsent', JSON.stringify([{ key: 'cut', name: 'march.csv', state: 'uploading' }]))
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), 'Use the March list too')
    await userEvent.click(c.getByRole('button', { name: 'Open chat' }))
    await waitFor(() => expect(getRoute().path).toBe('/work/recipients'))
    const files = within(await within(canvasElement).findByRole('group', { name: 'Attached files' }))
    await waitFor(() => expect(files.getByText('march.csv')).toBeVisible())
    await expect(files.getByText('Didn’t finish uploading. Attach it again.')).toBeVisible()
  },
}

export const WorkHomeNoProjects: Story = {
  ...page('/work', { fresh: true }),
  name: 'Work home, no projects',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Project: none' }))
    const menu = within(await screen.findByRole('menu', { name: 'Project' }))
    await waitFor(() => expect(menu.getByText('No projects yet.')).toBeVisible())
    await expect(menu.getAllByRole('menuitem').map(i => i.textContent.trim())).toEqual(['New project…'])
  },
}

export const WorkHomeComputer: Story = {
  ...page('/work'),
  name: 'Work home, this computer',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const chip = c.getByRole('button', { name: 'Computer: Your computer' })
    await expect(chip).not.toHaveAttribute('aria-pressed')
    await expect(c.getByRole('radio', { name: 'Chat' })).toBeChecked()
    await userEvent.click(chip)
    await expect(chip).toHaveAttribute('aria-expanded', 'true')
    await expect(c.getByRole('radio', { name: 'Chat' })).toBeChecked()
  },
}

export const WorkHomeDestinations: Story = {
  ...page('/work'),
  name: 'Work home, the computer picker open',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Computer: Your computer' }))
    const menu = within(await screen.findByRole('menu', { name: 'Computer' }))
    await expect(menu.getByRole('menuitemradio', { name: 'Tuấn’s MacBook Pro' })).toHaveAttribute('aria-checked', 'true')
    await waitFor(() => expect(menu.getByRole('menuitem', { name: 'Add computer…' })).toBeVisible())
  },
}

const seen = '2027-01-15T09:12:00.000Z'
const ready: ComputerAgent[] = [
  { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' },
  { id: 'codex', name: 'Codex', version: '0.177.3', model: null },
]
const STUDIO: Computer = { id: 'mach_studio', name: 'Studio Mac', os: 'macOS 15.2', status: 'online', lastSeenAt: seen, agents: ready, runnerVersion: '0.2.0', updateAvailable: false }
const THINKPAD: Computer = { id: 'mach_thinkpad', name: 'ThinkPad', os: 'Ubuntu 24.04', status: 'offline', lastSeenAt: seen, agents: ready, runnerVersion: '0.2.0', updateAvailable: false }
const UBUNTU: Computer = {
  id: 'mach_ubuntu', name: 'Office desktop', os: 'Ubuntu 24.04', status: 'online', lastSeenAt: seen, runnerVersion: '0.2.0', updateAvailable: false,
  agents: [ready[0]!, { id: 'codex', name: 'Codex', version: '0.177.3', model: null, problem: 'signed_out' }],
}

const THINKPAD_CODEX: Computer = { ...THINKPAD, agents: [ready[1]!] }

export const WorkHomePickForAgentGone: Story = {
  ...page('/work', { setup: () => update(s => ({ computers: [{ ...STUDIO, agents: [ready[0]!] }], workView: { ...s.workView, runWith: { agent: 'codex', model: 'gpt-5-codex-mini' } } })) }),
  name: 'Work home, a pick for an agent that is no longer ready stays that pick',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    await expect(await c.findByRole('button', { name: 'Model: GPT-5 Codex Mini' })).toBeVisible()
    update(s => ({ workView: { ...s.workView, runWith: null as unknown as undefined } }))
    await waitFor(() => expect(c.getByRole('button', { name: /^Model: Claude/ })).toBeVisible())
  },
}

export const WorkHomePickElsewhere: Story = {
  ...page('/work', { setup: () => update(s => ({ computers: [{ ...STUDIO, agents: [ready[0]!] }, THINKPAD_CODEX], workView: { ...s.workView, runWith: { agent: 'codex', model: null } } })) }),
  name: 'Work home, a pick for an agent that only an offline computer has stays that pick',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    await expect(await c.findByRole('button', { name: /^Model: Codex/ })).toBeVisible()
    update(s => ({ workView: { ...s.workView, runWith: null as unknown as undefined } }))
    await waitFor(() => expect(c.getByRole('button', { name: /^Model: Claude/ })).toBeVisible())
  },
}

export const WorkHomeComputers: Story = {
  ...page('/work', { setup: () => update({ computers: [STUDIO, THINKPAD] }) }),
  name: 'Work home, two computers',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Computer: Studio Mac' }))
    const menu = within(await screen.findByRole('menu', { name: 'Computer' }))
    await expect(menu.getByRole('menuitemradio', { name: 'Studio Mac' })).toHaveAttribute('aria-checked', 'true')
    const offline = menu.getByRole('menuitemradio', { name: /^ThinkPad/ })
    await expect(offline).toHaveTextContent('Offline')
    await expect(offline).toHaveAttribute('aria-checked', 'false')
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    await expect(c.getByRole('button', { name: 'Computer: ThinkPad, offline' })).toBeVisible()
    await expect(c.getByRole('radio', { name: 'Chat' })).toBeChecked()
    await expect(getState().workView?.runWith).toMatchObject({ machine: 'mach_thinkpad' })
    await expect(getState().computer.machine).not.toBe('mach_thinkpad')
    update(s => ({ workView: { ...s.workView, runWith: null as unknown as undefined } }))
  },
}

const CLAUDE_ONLY: Computer = { ...STUDIO, id: 'mach_claude', name: 'Claude Mac', agents: [{ ...ready[0]!, model: null }] }

export const WorkHomeOneAgent: Story = {
  ...page('/work', { setup: () => update(s => ({ computers: [CLAUDE_ONLY], computer: { ...s.computer, agent: 'codex' } })) }),
  name: 'Work home, a computer with only Claude Code',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    const picker = c.getByRole('button', { name: /^Model: Claude/ })
    await userEvent.click(picker)
    const menu = within(await screen.findByRole('menu', { name: 'Model' }))
    await waitFor(() => expect(menu.getByText('Claude Code')).toBeVisible())
    await expect(menu.queryByText('Codex')).toBeNull()
    await expect(menu.queryByRole('menuitemradio', { name: /GPT/ })).toBeNull()
    await userEvent.click(menu.getByRole('menuitemradio', { name: 'Claude Sonnet' }))
    await expect(c.getByRole('button', { name: 'Model: Claude Sonnet' })).toBeVisible()
  },
}

const CODEX_MODELS: Computer = { ...STUDIO, agents: [ready[0]!, { id: 'codex', name: 'Codex', version: '0.177.3', model: null, models: ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6-luna'] }] }

export const WorkHomeCodexModels: Story = {
  ...page('/work', { setup: () => update(s => ({ computers: [CODEX_MODELS], computer: { ...s.computer, agent: 'codex', models: { codex: 'gpt-5-codex' } } })) }),
  name: 'Work home, Codex offers its default and the models the computer reports',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    await userEvent.click(c.getByRole('button', { name: 'Model: Codex default' }))
    const menu = within(await screen.findByRole('menu', { name: 'Model' }))
    await waitFor(() => expect(menu.getByRole('menuitemradio', { name: 'Codex default' })).toHaveAttribute('aria-checked', 'true'))
    await waitFor(() => expect(menu.getByRole('menuitemradio', { name: 'GPT-6.2 Sol' })).toBeVisible())
    await expect(menu.queryByRole('menuitemradio', { name: /GPT-5 Codex/ })).toBeNull()
  },
}

export const WorkHomeNoComputer: Story = {
  ...page('/work', { setup: () => demoState('not_connected') }),
  name: 'Work home, no computer on this device',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const chip = c.getByRole('button', { name: 'Add computer' })
    await expect(chip).not.toHaveAttribute('aria-haspopup')
    await pickMode(c, 'Code')
    await expect(c.getByText('Add a computer so Legan can start.', { ignore: '.sr-only' })).toBeVisible()
    await userEvent.click(chip)
    await waitFor(() => expect(getRoute().path).toBe('/router'))
  },
}

export const WorkHomeNoComputerSend: Story = {
  ...page('/work', { setup: () => demoState('not_connected') }),
  name: 'Work home, no computer on this device, send',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveAttribute('placeholder', 'What should Legan work on?')
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), 'Draft the client FAQ{Enter}')
    await waitFor(() => expect(getRoute().path).toBe('/router'))
    await expect(getState().agentSessions.some(s => s.title === 'Draft the client FAQ')).toBe(false)
  },
}

let codes = 0
const pairingCode = async () => {
  codes += 1
  const code = `ABCD234${codes % 10}`
  return { code, expiresAt: new Date(Date.now() + 600_000).toISOString(), commands: { unix: `curl -fsSL https://legan.app/install.sh | LEGAN_CODE=${code} bash`, windows: `$env:LEGAN_CODE='${code}'; irm https://legan.app/install.ps1 | iex` } }
}
function WithPairing({ Story }: { Story: StoryFn }) {
  useEffect(() => {
    const machines = api().machines
    const before = machines.pairingCode
    machines.pairingCode = pairingCode
    return () => { machines.pairingCode = before }
  }, [])
  return <Story />
}
const withPairing: Decorator[] = [Story => <WithPairing Story={Story} />]
function OnWindows({ Story }: { Story: StoryFn }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    Object.defineProperty(navigator, 'platform', { value: 'Win32', configurable: true })
    Object.defineProperty(navigator, 'userAgentData', { value: { platform: 'Windows' }, configurable: true })
    setReady(true)
    return () => { const loose: { platform?: string; userAgentData?: unknown } = navigator; delete loose.platform; delete loose.userAgentData }
  }, [])
  return ready && <Story />
}

const COPY_COMMAND = /^Copy command: /
const openAddComputer = async (canvasElement: HTMLElement, command = /LEGAN_CODE=ABCD234\d bash/) => {
  const c = await home(canvasElement)
  await userEvent.click(c.getByRole('button', { name: /^Computer: / }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Add computer…' }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Add computer' }))
  await waitFor(() => expect(dialog.getByRole('button', { name: COPY_COMMAND })).toHaveAccessibleName(command))
  await waitFor(() => expect(dialog.getByRole('button', { name: COPY_COMMAND })).toBeVisible())
  return { c, dialog }
}
const statusWith = (dialog: Canvas, text: string) => dialog.getAllByRole('status').find(el => el.textContent!.includes(text))
const WINDOWS_COMMAND = /\$env:LEGAN_CODE='ABCD234\d'; irm https:\/\/legan\.app\/install\.ps1 \| iex/

export const WorkHomeAddComputer: Story = {
  ...page('/work', { setup: () => update({ computers: [STUDIO] }) }),
  name: 'Work home, add computer',
  decorators: withPairing,
  play: async ({ canvasElement }) => {
    const { dialog } = await openAddComputer(canvasElement)
    await expect(dialog.getByRole('radio', { name: 'macOS / Linux' })).toBeChecked()
    await expect(statusWith(dialog, 'Waiting for computer…')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Done' })).toBeVisible()
    await userEvent.click(dialog.getByRole('radio', { name: 'Windows' }))
    await waitFor(() => expect(dialog.getByRole('button', { name: COPY_COMMAND })).toHaveAccessibleName(WINDOWS_COMMAND))
    await userEvent.click(dialog.getByRole('radio', { name: 'macOS / Linux' }))
    await waitFor(() => expect(dialog.getByRole('button', { name: COPY_COMMAND })).toHaveAccessibleName(/curl -fsSL https:\/\/legan\.app\/install\.sh/))
  },
}

export const WorkHomeAddComputerOnWindows: Story = {
  ...page('/work', { setup: () => update({ computers: [STUDIO] }) }),
  name: 'Work home, add computer on Windows',
  decorators: [...withPairing, Story => <OnWindows Story={Story} />],
  play: async ({ canvasElement }) => {
    const { dialog } = await openAddComputer(canvasElement, WINDOWS_COMMAND)
    await expect(dialog.getByRole('radio', { name: 'Windows' })).toBeChecked()
    await expect(dialog.getByRole('radio', { name: 'macOS / Linux' })).not.toBeChecked()
  },
}

export const WorkHomeComputerChecking: Story = {
  ...page('/work', { setup: () => update({ computers: [STUDIO] }) }),
  name: 'Work home, computer connected, checking its agents',
  decorators: withPairing,
  play: async ({ canvasElement }) => {
    const { c, dialog } = await openAddComputer(canvasElement)
    update(state => ({ computers: [...state.computers!, { ...UBUNTU, status: 'offline', lastSeenAt: null, agents: [], runnerVersion: null }] }))
    await waitFor(() => expect(getState().computer.machine).toBe('mach_ubuntu'))
    await expect(await c.findByRole('button', { name: 'Computer: Office desktop, checking', hidden: true })).toBeInTheDocument()
    await waitFor(() => expect(statusWith(dialog, 'Connected')).toBeVisible())
    await expect(within(statusWith(dialog, 'Connected')!).getByText('Office desktop')).toBeVisible()
    await waitFor(() => expect(dialog.getByText('Checking agents…')).toBeVisible())
    update(state => ({ computers: state.computers!.map(m => m.id === UBUNTU.id ? UBUNTU : m) }))
    await expect(await c.findByRole('button', { name: 'Computer: Office desktop', hidden: true })).toBeInTheDocument()
    await waitFor(() => expect(dialog.getByRole('listitem', { name: 'Claude Code: Ready' })).toBeVisible())
    await expect(dialog.queryByText(/^Checking /)).toBeNull()
  },
}

export const WorkHomeComputerConnected: Story = {
  ...page('/work', { setup: () => update({ computers: [STUDIO] }) }),
  name: 'Work home, computer connected',
  decorators: withPairing,
  play: async ({ canvasElement }) => {
    const { c, dialog } = await openAddComputer(canvasElement)
    update(state => ({ computers: [...state.computers!, UBUNTU] }))
    await waitFor(() => expect(statusWith(dialog, 'Connected')).toBeVisible())
    await expect(within(statusWith(dialog, 'Connected')!).getByText('Office desktop')).toBeVisible()
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Copy codex login' })).toBeVisible())
    await expect(dialog.queryByText(/Expires in/)).toBeNull()
    await waitFor(() => expect(getState().computer.machine).toBe('mach_ubuntu'))
    await expect(c.getByRole('button', { name: 'Computer: Office desktop', hidden: true })).toBeInTheDocument()
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Done' })).toHaveFocus())
  },
}

const LONG_NAME = 'Quarterly filing plan with every regional appendix, the signed vendor agreements and the final pricing review notes, version 12.pdf'
const MANY_FILES = [
  { key: 'a', name: 'client-notes.md', state: 'uploading', progress: 7 },
  { key: 'b', name: 'client-notes.md', state: 'uploading', progress: 42 },
  { key: 'c', name: LONG_NAME, state: 'uploading', progress: 63 },
  { key: 'd', name: 'budget.xlsx', state: 'failed', error: 'The upload failed.' },
  ...Array.from({ length: 16 }, (_, i) => ({ key: `f${i}`, name: `appendix-${i + 1}.pdf`, state: 'ready', text: 'ok' })),
] as Parameters<typeof WorkFiles>[0]['files']

const READING_FILES = [
  { key: 'a', name: 'client-notes.md', state: 'ready', text: 'ok' },
  { key: 'b', name: LONG_NAME, state: 'ready', text: 'waiting', reading: true },
  { key: 'c', name: 'budget.xlsx', state: 'ready', text: 'waiting' },
] as Parameters<typeof WorkFiles>[0]['files']

export const WorkHomeFilesReading: Story = {
  name: 'Work home, a file still being read',
  render: () => <div className="as-hero-col" style={{ margin: '40px auto' }}><WorkFiles files={READING_FILES} onRemove={() => {}} /></div>,
  play: async ({ canvasElement }) => {
    const row = within(canvasElement).getByRole('group', { name: 'Attached files' })
    await expect(within(row).getAllByText('Reading the text…')).toHaveLength(1)
    await expect(within(row).getAllByText(/will try again/)).toHaveLength(1)
  },
}

export const WorkHomeManyFiles: Story = {
  name: 'Work home, many files',
  render: () => <div className="as-hero-col" style={{ margin: '40px auto' }}><WorkFiles files={MANY_FILES} onRemove={() => {}} /></div>,
  play: async ({ canvasElement }) => {
    const row = within(canvasElement).getByRole('group', { name: 'Attached files' })
    await expect(row).toHaveClass('scroll-fade')
    const chips = [...row.querySelectorAll('.reslink')]
    await expect(chips).toHaveLength(20)
    const style = getComputedStyle(row)
    const contentTop = row.getBoundingClientRect().top + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop)
    await expect(Math.abs(chips[0]!.getBoundingClientRect().top - contentTop)).toBeLessThanOrEqual(0.5)
    await expect(Math.abs(chips[0]!.getBoundingClientRect().width - chips[1]!.getBoundingClientRect().width)).toBeLessThanOrEqual(0.5)
    const long = chips[2]!
    await expect(long.querySelector('.reslink-sub')!.getBoundingClientRect().right).toBeLessThanOrEqual(long.getBoundingClientRect().right)
    await expect(long.querySelector('.reslink-sub')).toHaveTextContent('Uploading 63%')
    const probe = document.createElement('span')
    probe.style.color = 'var(--error-text)'
    row.append(probe)
    await expect(getComputedStyle(chips[3]!.querySelector('.reslink-sub')!).color).toBe(getComputedStyle(probe).color)
    probe.remove()
  },
}

const settledStyle = async (el: Element, prop: 'boxShadow' | 'borderColor', not: string) => {
  await waitFor(() => expect(getComputedStyle(el)[prop]).not.toBe(not))
  return getComputedStyle(el)[prop]
}

export const WorkHomeFocusShows: Story = {
  ...page('/work'),
  name: 'Work home, the card shows focus',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const input = c.getByRole('textbox', { name: 'Message Legan' })
    const card = input.closest('.composer-card')!
    input.blur()
    await waitFor(() => expect(input).not.toHaveFocus())
    const style = getComputedStyle(card)
    await expect(style.transitionProperty).toBe('box-shadow, border-color')
    await expect(style.transitionDuration).toBe('0.15s, 0.15s')
    await expect(style.transitionTimingFunction).toBe('cubic-bezier(0.23, 1, 0.32, 1), cubic-bezier(0.23, 1, 0.32, 1)')
    await settled(card)
    const blurred = { shadow: style.boxShadow, border: style.borderColor }
    await userEvent.click(input)
    await expect(await settledStyle(card, 'boxShadow', blurred.shadow)).not.toBe(blurred.shadow)
    await expect(await settledStyle(card, 'borderColor', blurred.border)).not.toBe(blurred.border)
  },
}

export const WorkHomeReplyShowsFocus: Story = {
  ...page('/work'),
  name: 'Work home, the reply shows focus',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), 'Summarize the client notes{Enter}')
    const reply = await c.findByRole('textbox', { name: 'Reply' })
    await c.findByRole('button', { name: /^Worked for/ })
    await c.findByRole('button', { name: 'Send' })
    await settled(document)
    const pill = reply.closest('.as-reply')!
    reply.blur()
    const style = getComputedStyle(pill)
    await expect(style.transitionTimingFunction).toBe('cubic-bezier(0.23, 1, 0.32, 1)')
    await settled(pill)
    const blurred = style.boxShadow
    await userEvent.click(reply)
    await expect(await settledStyle(pill, 'boxShadow', blurred)).not.toBe(blurred)
  },
}

export const WorkHomeDropFile: Story = {
  ...page('/work'),
  name: 'Work home, drop a file',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const input = c.getByRole('textbox', { name: 'Message Legan' })
    const data = new DataTransfer()
    data.items.add(new File(['launch'], 'brief.txt', { type: 'text/plain' }))
    const over = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data })
    input.dispatchEvent(over)
    const drop = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data })
    input.dispatchEvent(drop)
    await expect(over.defaultPrevented).toBe(true)
    await expect(drop.defaultPrevented).toBe(true)
    await expect(getRoute().path).toBe('/work')
  },
}

const rectOf = (el: Element) => {
  const { x, y, width, height } = el.getBoundingClientRect()
  return { x, y, width, height }
}
const DROP_DRAFT = 'Summarize the attached contracts and flag every renewal date'
const withDropDraft = { setup: () => saveDraft('work', DROP_DRAFT) }
const dropParts = async (canvasElement: HTMLElement) => {
  const c = await home(canvasElement)
  const input = c.getByRole('textbox', { name: 'Message Legan' })
  await expect(input).toHaveValue(DROP_DRAFT)
  const col = input.closest<HTMLElement>('.as-hero-col')!
  const parts = { modes: c.getByRole('radiogroup', { name: 'Mode' }), card: input.closest('.composer-card')!, input }
  return { col, parts }
}
function Dropping({ Story }: { Story: StoryFn }) {
  useEffect(() => {
    const mark = setInterval(() => {
      const col = document.querySelector<HTMLElement>('.as-hero-col')
      if (!col) return
      col.dataset['drop'] = 'true'
      clearInterval(mark)
    }, 20)
    return () => clearInterval(mark)
  }, [])
  return <Story />
}

export const WorkHomeDropRest: Story = {
  ...page('/work', withDropDraft),
  name: 'Work home, a draft before a drop',
  play: async ({ canvasElement }) => {
    const { col } = await dropParts(canvasElement)
    await expect(col).not.toHaveAttribute('data-drop')
  },
}

export const WorkHomeDropState: Story = {
  ...page('/work', withDropDraft),
  decorators: [Story => <Dropping Story={Story} />],
  name: 'Work home, files dragged over the card',
  play: async ({ canvasElement }) => {
    const { col, parts } = await dropParts(canvasElement)
    const card = parts.card
    await waitFor(() => expect(getComputedStyle(card, '::after').opacity).toBe('1'))
    await expect(getComputedStyle(card, '::after').content).toBe('"Drop files to add them"')
    const over = Object.fromEntries(Object.entries(parts).map(([k, el]) => [k, rectOf(el)]))
    delete col.dataset['drop']
    for (const [k, el] of Object.entries(parts)) await expect(rectOf(el)).toEqual(over[k])
    col.dataset['drop'] = 'true'
  },
}

const listOf = (value: string) => value.split(/,\s*(?![^(]*\))/)

export const WorkChatSuggestMotion: Story = {
  name: 'Work chat, Start this task motion',
  render: () => <div style={{ padding: 40 }} />,
  play: async ({ canvasElement }) => {
    const button = document.createElement('button')
    button.className = 'as-suggest'
    button.textContent = 'Start this task'
    canvasElement.firstElementChild!.append(button)
    const style = getComputedStyle(button)
    await expect(style.transitionProperty).toBe('background, color, transform')
    const probe = document.createElement('span')
    probe.style.transition = 'opacity var(--speed-highlight-out) var(--ease-quad-out)'
    canvasElement.append(probe)
    const easing = getComputedStyle(probe).transitionTimingFunction
    const out = getComputedStyle(probe).transitionDuration
    probe.remove()
    await expect(listOf(style.transitionTimingFunction).slice(0, 2)).toEqual([easing, easing])
    await expect(listOf(style.transitionDuration).slice(0, 2)).toEqual([out, out])
  },
}

const leftOf = (el: Element) => el.getBoundingClientRect().left
function InCode({ Story }: { Story: StoryFn }) {
  useEffect(() => {
    const pick = setInterval(() => {
      const code = [...document.querySelectorAll<HTMLElement>('[role=radio]')].find(r => r.textContent!.trim() === 'Code')
      if (!code) return
      if (code.getAttribute('aria-checked') !== 'true') code.click()
      clearInterval(pick)
    }, 20)
    return () => clearInterval(pick)
  }, [])
  return <Story />
}
const inCode: Decorator[] = [Story => <InCode Story={Story} />]

export const WorkHomeAgentsChecking: Story = {
  ...page('/work', { setup: () => update({ computers: [{ ...STUDIO, lastSeenAt: null, agents: [] }] }) }),
  name: 'Work home, checking the computer’s agents',
  decorators: inCode,
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const checking = await c.findByRole('button', { name: 'Model: checking agents' })
    await expect(checking).toBeEnabled()
    await expect(c.getByRole('button', { name: 'Computer: Your computer, checking' })).toBeVisible()
    await userEvent.click(checking)
    await waitFor(() => expect(within(screen.getByRole('menu', { name: 'Model' })).getByText('Checking what is ready on your computer…')).toBeVisible())
    await userEvent.keyboard('{Escape}')
    const project = c.getByRole('button', { name: /^Project/ })
    const left = leftOf(project)
    update({ computers: [STUDIO] })
    await c.findByRole('button', { name: /^Model: / })
    await expect(leftOf(project)).toBe(left)
  },
}

export const WorkHomeNoAgentReady: Story = {
  ...page('/work', { setup: () => update({ computers: [{ ...STUDIO, agents: [] }] }) }),
  name: 'Work home, no agent ready',
  decorators: [...withPairing, ...inCode],
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Model: no agent ready' }))
    await waitFor(() => expect(within(screen.getByRole('menu', { name: 'Model' })).getByText('Legan can’t work on this computer yet.')).toBeVisible())
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Set up an agent…' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Add computer' })).toBeVisible())
    await expect(getRoute().path).toBe('/work')
  },
}

const manyIssues = () => update(s => {
  const base = s.issues.find(i => i.id === 'ADV-84')!
  const extra = Array.from({ length: 300 }, (_, n) => ({ ...base, id: `ADV-${1000 + n}`, number: 1000 + n, title: `Check client region ${n + 1}`, assignee: n % 3 ? null : s.session.me }))
  return { issues: [...s.issues, ...extra] }
})

export const WorkHomeManyIssues: Story = {
  ...page('/work', { setup: manyIssues }),
  name: 'Work home, 300 more issues in the add menu',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Add to chat' }))
    const attach = within(await screen.findByRole('menu', { name: 'Add to chat' }))
    await waitFor(() => expect(attach.queryAllByRole('menuitemcheckbox').length).toBeGreaterThan(0))
    await expect(attach.queryAllByRole('menuitemcheckbox').length).toBeLessThanOrEqual(60)
    await expect(attach.getByRole('menuitem', { name: /^Showing 30 of \d+\. Type to narrow\.$/ })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.type(screen.getByRole('textbox', { name: 'Add to chat…' }), 'region 299')
    await waitFor(() => expect(attach.getAllByRole('menuitemcheckbox')).toHaveLength(1))
    await userEvent.keyboard('{Enter}')
    await userEvent.keyboard('{Escape}')
    await expect(issueChip(c, 'ADV-1298 Check client region 299')).toBeVisible()
    await expect(getRoute().query['issue']).toBe('ADV-1298')
  },
}

const KEPT_SOURCE = 'doc-story-roast', HANDED_SOURCE = 'doc-story-stock'
const twoSources = () => {
  update(s => ({
    documents: [...[[KEPT_SOURCE, 'Roast log'], [HANDED_SOURCE, 'Stock note']].map(([id, title]) => ({ id, title, team: null, owner: s.session.me, body: [] }) as unknown as Doc), ...s.documents],
    workDraft: { sources: [HANDED_SOURCE] },
  }))
  saveDraft('work', 'Read both and compare')
  keepExtras('work', { sources: [KEPT_SOURCE] })
}

export const WorkHomeSourcesSent: Story = {
  ...page('/work', { setup: twoSources }),
  name: 'Work home, a page that hands over a source adds it to the unsent ones, and sending clears them',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await expect(c.getByRole('button', { name: 'Remove Roast log' })).toBeVisible()
    await expect(c.getByRole('button', { name: 'Remove Stock note' })).toBeVisible()
    await userEvent.click(c.getByRole('textbox', { name: 'Message Legan' }))
    await userEvent.keyboard('{Control>}{Shift>}{Enter}{/Shift}{/Control}')
    await waitFor(() => expect(c.queryByRole('button', { name: /^Remove (Roast log|Stock note)$/ })).toBeNull())
    await expect(extrasOf('work').sources).toEqual([])
    await expect(getState().runs.find(run => run.sources?.includes(KEPT_SOURCE))?.sources).toEqual([KEPT_SOURCE, HANDED_SOURCE])
    await expect(getRoute().path).toBe('/work')
  },
}

function OpensAddMenu({ Story }: { Story: StoryFn }) {
  useEffect(() => {
    const open = setInterval(() => {
      const button = document.querySelector<HTMLButtonElement>('button[aria-label="Add to chat"]')
      if (!button) return
      if (button.getAttribute('aria-expanded') !== 'true') button.click()
      clearInterval(open)
    }, 20)
    return () => clearInterval(open)
  }, [])
  return <Story />
}

export const WorkHomeAddMenu: Story = {
  ...page('/work', { setup: manyIssues }),
  decorators: [Story => <OpensAddMenu Story={Story} />],
  name: 'Work home, the add menu open with its Issues section',
  play: async () => {
    await screen.findByRole('menu', { name: 'Add to chat' })
  },
}

function SearchesAddMenu({ Story }: { Story: StoryFn }) {
  useEffect(() => {
    const step = setInterval(() => {
      const search = document.querySelector<HTMLInputElement>('input[aria-label="Add to chat…"]')
      const cut = [...document.querySelectorAll('[role=menuitem]')].find(item => item.textContent!.startsWith('Showing ') && item.textContent!.includes('300'))
      if (cut) {
        cut.scrollIntoView({ block: 'end' })
        clearInterval(step)
        return
      }
      if (search) {
        if (search.value !== 'client region') {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'client region')
          search.dispatchEvent(new Event('input', { bubbles: true }))
        }
        return
      }
      const button = document.querySelector<HTMLButtonElement>('button[aria-label="Add to chat"]')
      if (button && button.getAttribute('aria-expanded') !== 'true') button.click()
    }, 20)
    return () => clearInterval(step)
  }, [])
  return <Story />
}

export const WorkHomeIssueSearchCut: Story = {
  ...page('/work', { setup: manyIssues }),
  decorators: [Story => <SearchesAddMenu Story={Story} />],
  name: 'Work home, an issue search with more matches than it shows',
  play: async () => {
    const menu = within(await screen.findByRole('menu', { name: 'Add to chat' }))
    await waitFor(() => expect(menu.getByRole('menuitem', { name: 'Showing 30 of 300. Type to narrow.' })).toBeInTheDocument())
  },
}

const dockChips = (canvasElement: HTMLElement) => [...canvasElement.querySelectorAll('.as-hero-composer .composer-left button')]
  .map(b => (b.getAttribute('aria-label') || b.textContent)!.split(':')[0]!.trim())
const pickMode = async (c: Canvas, name: string) => {
  await userEvent.click(c.getByRole('radio', { name }))
  await waitFor(() => expect(c.getByRole('radio', { name })).toBeChecked())
}

export const WorkHomeDockSameChips: Story = {
  ...page('/work', { setup: () => update({ computers: [STUDIO] }) }),
  name: 'Work home, the dock keeps its chips with and without a computer',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const read = async () => {
      await pickMode(c, 'Chat')
      const chat = dockChips(canvasElement)
      await pickMode(c, 'Code')
      return { chat, code: dockChips(canvasElement) }
    }
    const online = await read()
    await expect(online).toEqual({ chat: ['Model', 'Project'], code: ['Model', 'Project'] })
    update({ computers: [] })
    await waitFor(() => expect(c.getByRole('button', { name: 'Add computer' })).toBeVisible())
    await expect(await read()).toEqual(online)
    update({ computers: [{ ...STUDIO, status: 'offline' }] })
    await waitFor(() => expect(c.getByRole('button', { name: /^Computer: Your computer, offline/ })).toBeVisible())
    await expect(await read()).toEqual(online)
  },
}

const menuItems = () => ['menuitem', 'menuitemradio', 'menuitemcheckbox'].flatMap(role => within(screen.getByRole('menu')).queryAllByRole(role))
const rowMenus = (canvasElement: HTMLElement) => [...canvasElement.querySelectorAll('.composer-modes-row [aria-haspopup=menu]')]

export const WorkHomeNoOneItemMenu: Story = {
  ...page('/work', { setup: () => update({ computers: [] }) }),
  name: 'Work home, no menu in the tab row opens with one item',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    update({ computers: [STUDIO] })
    const chip = await c.findByRole('button', { name: /^Computer: Your computer/ })
    await expect(rowMenus(canvasElement)).toEqual([chip])
    await userEvent.click(chip)
    await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(2))
  },
}

const textAfter = (col: Node, card: Node) => {
  const walk = document.createTreeWalker(col, NodeFilter.SHOW_TEXT)
  const found: string[] = []
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    if (node.textContent!.trim() && !card.contains(node) && card.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) found.push(node.textContent!.trim())
  }
  return found
}

export const WorkHomeNothingUnderCard: Story = {
  ...page('/work?issue=ADV-84', {
    setup: () => update(s => ({ agentSessions: s.agentSessions.map(x => x.id === 'recipients' ? { ...x, issue: 'ADV-84' } : x) })),
  }),
  name: 'Work home, nothing sits under the card',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await pickMode(c, 'Code')
    await userEvent.click(c.getByRole('button', { name: 'Add to chat' }))
    await userEvent.click((await screen.findAllByRole('menuitemcheckbox'))[0]!)
    await userEvent.keyboard('{Escape}')
    const input = c.getByRole('textbox', { name: 'Message Legan' })
    await expect(input).toHaveAccessibleDescription(/is working on ADV-84/)
    const card = input.closest('.composer-card')!
    await expect(textAfter(input.closest('.as-hero-col')!, card)).toEqual([])
    await expect(card).toContainElement(c.getByRole('group', { name: /Chat sources/ }))
  },
}

export const WorkHomeNoComputerEnter: Story = {
  ...page('/work', { setup: () => update({ computers: [] }) }),
  name: 'Work home, Enter with no computer opens Add computer and keeps the draft',
  decorators: withPairing,
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await pickMode(c, 'Code')
    const input = c.getByRole('textbox', { name: 'Message Legan' })
    const send = c.getByRole('button', { name: 'Start coding' })
    await userEvent.type(input, 'Draft the client FAQ')
    await expect(send).toHaveAccessibleDescription(/computer/i)
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Add computer' })).toBeVisible())
    await expect(getRoute().path).toBe('/work')
    await expect(getState().agentSessions.some(s => s.title === 'Draft the client FAQ')).toBe(false)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add computer' })).toBeNull())
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveValue('Draft the client FAQ')
  },
}

const backInDraft = async (c: Canvas, draft: string) => {
  const dialog = within(await screen.findByRole('dialog', { name: 'Add computer' }))
  update(state => ({ computers: [...state.computers!, UBUNTU] }))
  await waitFor(() => expect(dialog.getByRole('button', { name: 'Done' })).toHaveFocus())
  await userEvent.click(dialog.getByRole('button', { name: 'Done' }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add computer' })).toBeNull())
  const input = c.getByRole('textbox', { name: 'Message Legan' }) as HTMLTextAreaElement
  await waitFor(() => expect(input).toHaveFocus())
  await expect([input.value, input.selectionStart, input.selectionEnd]).toEqual([draft, draft.length, draft.length])
  await expect(c.getByRole('radio', { name: 'Code' })).toBeChecked()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(getRoute().path).toMatch(/^\/work\/.+/))
}

export const WorkHomeDoneBackToDraft: Story = {
  ...page('/work', { setup: () => update({ computers: [] }) }),
  name: 'Work home, Done in Add computer returns to the draft and Enter sends it',
  decorators: withPairing,
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await pickMode(c, 'Code')
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), 'Sort the filing checklist')
    await userEvent.click(c.getByRole('button', { name: 'Add computer' }))
    await backInDraft(c, 'Sort the filing checklist')
  },
}

export const WorkHomeNoComputerEnterThenSend: Story = {
  ...page('/work', { setup: () => update({ computers: [] }) }),
  name: 'Work home, Enter with no computer, pair, Done, then Enter sends',
  decorators: withPairing,
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await pickMode(c, 'Code')
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), 'Draft the client FAQ{Enter}')
    await backInDraft(c, 'Draft the client FAQ')
  },
}

export const WorkHomeTabs: Story = {
  ...page('/work'),
  name: 'Work home, Issue, Chat and Code tabs',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const tabs = within(c.getByRole('radiogroup', { name: 'Mode' })).getAllByRole('radio')
    await expect(tabs.map(t => t.textContent.trim())).toEqual(['Issue', 'Chat', 'Code'])
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), 'Fix the filing date')
    await userEvent.click(c.getByRole('radio', { name: 'Issue' }))
    const form = within(await c.findByRole('group', { name: 'New issue' }))
    await expect(form.getByRole('textbox', { name: 'Issue title' })).toHaveValue('Fix the filing date')
    await expect(form.getByRole('textbox', { name: 'Description' })).toBeVisible()
    await expect(form.getByRole('button', { name: 'Create issue' })).toBeVisible()
    await userEvent.click(c.getByRole('radio', { name: 'Chat' }))
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveValue('Fix the filing date')
  },
}

export const WorkHomeTabsHoldHeight: Story = {
  ...page('/work'),
  name: 'Work home, the card holds one height across tabs',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const chat = () => c.getByRole('textbox', { name: 'Message Legan' }).closest<HTMLElement>('.composer-card')!.offsetHeight
    const start = chat()
    await userEvent.click(c.getByRole('radio', { name: 'Issue' }))
    const issue = (await c.findByRole('group', { name: 'New issue' })).offsetHeight
    await userEvent.click(c.getByRole('radio', { name: 'Chat' }))
    const back = chat()
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    await expect([issue, back, chat()]).toEqual([start, start, start])
  },
}

export const WorkHomeChatModelShort: Story = {
  ...page('/work'),
  name: 'Work home, Chat model chip shows the short name',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const chip = c.getByRole('button', { name: /^Model: Claude Opus/ })
    await expect(chip).toHaveTextContent(/^\s*Opus\s*$/)
  },
}

export const WorkHomeOneOnline: Story = {
  ...page('/work', { setup: () => update({ computers: [STUDIO] }) }),
  name: 'Work home, one computer online',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const chip = c.getByRole('button', { name: 'Computer: Your computer' })
    await expect(chip.querySelector('.as-computer-dot')).toBeNull()
    await expect(c.getByRole('radio', { name: 'Chat' })).toBeChecked()
    await expect(c.getByRole('button', { name: 'Start chat' })).not.toHaveAccessibleDescription()
  },
}

const modelChip = (c: Canvas) => c.getByRole('button', { name: /^Model: / })

export const WorkHomeNoComputerModel: Story = {
  ...page('/work', { setup: () => update({ computers: [] }) }),
  name: 'Work home, Code with no computer names the model it will use',
  decorators: withPairing,
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await pickMode(c, 'Code')
    await expect(modelChip(c).textContent.trim()).toBe('Opus')
    await expect(modelChip(c)).toHaveAccessibleName('Model: Claude Opus')
  },
}

export const WorkHomeNoComputerNoModel: Story = {
  ...page('/work', { setup: () => update(s => ({ computers: [], computer: { ...s.computer, models: {} } })) }),
  name: 'Work home, Code with no computer and no model known names the agent',
  decorators: withPairing,
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await pickMode(c, 'Code')
    await expect(modelChip(c).textContent.trim()).toBe('Claude Code')
    await expect(modelChip(c)).toHaveAccessibleName('Model: Claude Code')
  },
}

export const WorkHomeNoComputerChip: Story = {
  ...page('/work', { setup: () => update({ computers: [] }) }),
  name: 'Work home, no computer',
  decorators: withPairing,
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const chip = c.getByRole('button', { name: 'Add computer' })
    await expect(getComputedStyle(chip).boxShadow).not.toBe('none')
    await userEvent.click(chip)
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Add computer' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add computer' })).toBeNull())
  },
}

export const WorkHomeRecentResults: Story = {
  ...page('/work', { setup: () => update(s => {
    const [first, second] = s.documents
    const made = (id: string, document: string, ended: string) => ({ ...s.agentSessions[0]!, id, document, documents: [document], activities: [], runs: [{ id: 'run-' + id, state: 'done' as const, agent: 'claude' as const, startedAt: ended, endedAt: ended }] })
    return { agentSessions: [made('story-old', first!.id, '2026-11-01T09:00:00.000Z'), made('story-new', second!.id, '2026-11-02T09:00:00.000Z')] }
  }) }),
  name: 'Work home, recent results under the ask box',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const [first, second] = getState().documents
    const shelf = within(c.getByRole('region', { name: 'Recent results' }))
    const rows = shelf.getAllByRole('link')
    await expect(rows.map(row => row.querySelector('.as-shelf-name')!.textContent)).toEqual([second!.title, first!.title])
    await expect(rows[0]).toHaveAttribute('href', expect.stringContaining('/work/story-new'))
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), 'x')
    await waitFor(() => expect(c.queryByRole('region', { name: 'Recent results' })).toBeNull())
  },
}

export const WorkHomeStarts: Story = {
  ...page('/work', { setup: () => update({ agentSessions: [], runs: [] }) }),
  name: 'Work home, a new workspace starts from a deliverable',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(within(c.getByRole('region', { name: 'Start with' })).getByRole('button', { name: 'Review a contract' }))
    const box = c.getByRole('textbox', { name: 'Message Legan' })
    await expect((box as HTMLTextAreaElement).value).toMatch(/^Review the contract I attach\..*My client is $/)
    await expect(getState().agentSessions).toHaveLength(0)
    await waitFor(() => expect(c.getByRole('heading', { level: 1, name: 'What do you need done?' })).toBeVisible())
    await waitFor(() => expect(box).toHaveFocus())
  },
}

const chatRoute = { agent: 'codex', source: 'codex/mark/1', model: null } as const
let askedPick: SourcePick | null = null

function RuledElsewhere({ Story }: { Story: StoryFn }) {
  const [asked] = useState(() => scriptWillRun(async ({ pick }) => {
    askedPick = pick ?? null
    return {
      chosen: { ...chatRoute, agent: pick?.agent ?? chatRoute.agent, label: 'm…v@kestrel.example', model: pick?.model ?? null, machine: pick?.machine ?? UBUNTU.id, account: 'agac_1', reason: pick ? 'picked' : 'your_setting', because: pick?.machine ? 'picked' : 'same_source' },
      waiting: null, refused: null,
    }
  }))
  useEffect(() => () => scriptWillRun(null), [])
  return <Story key={String(asked)} />
}

export const WorkHomePickedComputerGone: Story = {
  ...page('/work', { setup: () => update(s => ({ computers: [STUDIO, { ...UBUNTU, agents: ready }, THINKPAD], computer: { ...s.computer, agent: 'claude', machine: UBUNTU.id, routes: { chat: chatRoute } }, workView: { ...s.workView, runWith: { machine: STUDIO.id, model: null } } })) }),
  decorators: Story => <RuledElsewhere Story={Story} />,
  name: 'Work home, new work goes to the computer the chip shows after the picked one was removed',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await waitFor(() => expect(c.getByRole('button', { name: 'Computer: Studio Mac' })).toBeVisible())
    await waitFor(() => expect(askedPick).toMatchObject({ machine: STUDIO.id }))
    update({ computers: [{ ...UBUNTU, agents: ready }, THINKPAD] })
    await waitFor(() => expect(c.getByRole('button', { name: 'Computer: Office desktop' })).toBeVisible())
    await waitFor(() => expect(askedPick?.machine ?? null).toBeNull())
  },
}

export const WorkHomeFollowsYourSetting: Story = {
  ...page('/work', { setup: () => update(s => ({ computers: [STUDIO, { ...UBUNTU, agents: ready }], computer: { ...s.computer, agent: 'claude', machine: STUDIO.id, routes: { chat: chatRoute } } })) }),
  decorators: Story => <RuledElsewhere Story={Story} />,
  name: 'Work home, a new job shows where your setting sends it, and a pick is for that job only',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    for (const mode of ['Chat', 'Code']) {
      await pickMode(c, mode)
      await waitFor(() => expect(c.getByRole('button', { name: 'Computer: Office desktop' })).toBeVisible())
      if (mode === 'Code') await expect(await c.findByRole('button', { name: /^Model: Codex/ })).toBeVisible()
      await userEvent.click(c.getByRole('button', { name: 'Computer: Office desktop' }))
      await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Studio Mac' }))
      await waitFor(() => expect(c.getByRole('button', { name: 'Computer: Studio Mac' })).toBeVisible())
      await expect(getState().workView?.runWith).toEqual({ machine: STUDIO.id, model: null })
      await waitFor(() => expect(askedPick).toEqual({ agent: 'codex', machine: STUDIO.id, model: null }))
      if (mode === 'Code') await expect(c.getByRole('button', { name: /^Model: Codex/ })).toBeVisible()
      await expect(c.queryByText(/^Uses /)).toBeNull()
      update(s => ({ workView: { ...s.workView, runWith: null as unknown as undefined } }))
      await waitFor(() => expect(c.getByRole('button', { name: 'Computer: Office desktop' })).toBeVisible())
    }
  },
}

export const WorkHomeOneOffline: Story = {
  ...page('/work', { setup: () => update({ computers: [THINKPAD] }) }),
  name: 'Work home, one computer offline',
  decorators: withPairing,
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const chip = c.getByRole('button', { name: 'Computer: Your computer, offline' })
    await expect(chip.querySelector('.as-computer-dot')).toHaveAttribute('data-state', 'offline')
    await pickMode(c, 'Code')
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), 'Sort the filing checklist')
    await expect(c.getByRole('button', { name: 'Start coding' })).toHaveAccessibleDescription('Your computer is offline. Wake it, or start Legan on it again.')
    await expect(c.getByText('Your computer is offline. Wake it, or start Legan on it again.', { ignore: '.sr-only' })).toBeVisible()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(getRoute().path).toBe('/router'))
    await expect(screen.queryByRole('dialog', { name: 'Add computer' })).toBeNull()
  },
}

export const WorkHomeOfflineChooseAnother: Story = {
  ...page('/work', { setup: () => update(s => ({ computers: [THINKPAD, STUDIO], computer: { ...s.computer, machine: THINKPAD.id } })) }),
  name: 'Work home, offline computer with another one online',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await pickMode(c, 'Code')
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), 'Sort the filing checklist{Enter}')
    const menu = within(await screen.findByRole('menu', { name: 'Computer' }))
    await userEvent.click(menu.getByRole('menuitemradio', { name: 'Studio Mac' }))
    await expect(c.getByRole('button', { name: 'Computer: Studio Mac' })).toBeVisible()
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveValue('Sort the filing checklist')
  },
}

export const WorkHomeCodeTab: Story = {
  ...page('/work', { setup: () => update({ computers: [STUDIO] }) }),
  decorators: inCode,
  name: 'Work home, Code tab',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await waitFor(() => expect(c.getByRole('radio', { name: 'Code' })).toBeChecked())
    await expect(dockChips(canvasElement)).toEqual(['Model', 'Project'])
  },
}

function InIssue({ Story }: { Story: StoryFn }) {
  useEffect(() => {
    const pick = setInterval(() => {
      const tab = [...document.querySelectorAll<HTMLElement>('[role=radio]')].find(r => r.textContent!.trim() === 'Issue')
      if (!tab) return
      if (tab.getAttribute('aria-checked') !== 'true') tab.click()
      clearInterval(pick)
    }, 20)
    return () => clearInterval(pick)
  }, [])
  return <Story />
}

export const WorkHomeIssueTab: Story = {
  ...page('/work', { setup: () => update({ computers: [STUDIO] }) }),
  decorators: [Story => <InIssue Story={Story} />],
  name: 'Work home, Issue tab',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const form = within(await c.findByRole('group', { name: 'New issue' }))
    await expect(form.getByRole('textbox', { name: 'Issue title' })).toHaveFocus()
    await expect(c.getByRole('button', { name: 'Computer: Your computer' })).toBeVisible()
  },
}

export const WorkHomeIssueCreate: Story = {
  ...page('/work'),
  name: 'Work home, create an issue from the Issue tab',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await pickMode(c, 'Issue')
    const form = within(await c.findByRole('group', { name: 'New issue' }))
    await userEvent.type(form.getByRole('textbox', { name: 'Issue title' }), 'Check the filing date')
    await userEvent.click(form.getByRole('button', { name: 'Create issue' }))
    const made = getState().issues.find(i => i.title === 'Check the filing date')
    await expect(made).toBeTruthy()
    const toast = await screen.findByText(`${made!.id} created`)
    await expect(getRoute().path).toBe('/work')
    await expect(getState().issueDrafts?.[made!.team!]).toBeUndefined()
    const fresh = within(await c.findByRole('group', { name: 'New issue' }))
    await waitFor(() => expect(fresh.getByRole('textbox', { name: 'Issue title' })).toHaveValue(''))
    await userEvent.click(within(toast.closest<HTMLElement>('.toast')!).getByRole('button', { name: 'View' }))
    await waitFor(() => expect(getRoute().path).toBe('/issue/' + made!.id))
  },
}

export const WorkHomeLinkedIssue: Story = {
  ...page('/work?issue=ADV-84'),
  name: 'Work home, a linked issue on the card',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const chip = issueChip(c, 'ADV-84 Clean up the client mailing list')
    await expect(chip.closest('.composer-card')).toBeTruthy()
    await expect(dockChips(canvasElement)).toEqual(['Model', 'Project'])
  },
}

export const WorkHomeIssueChipWords: Story = {
  ...page('/work'),
  decorators: [Story => <InIssue Story={Story} />],
  name: 'Work home, every issue chip says what it is',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const form = within(await c.findByRole('group', { name: 'New issue' }))
    const more = form.getAllByRole('button', { name: 'More actions' })
    await expect(more).toHaveLength(1)
    const words = within(more[0]!.closest<HTMLElement>('.ni-chips')!).getAllByRole('button')
      .filter(b => !['More actions', 'Attach file', 'More create options'].includes(b.getAttribute('aria-label')!))
      .map(b => b.textContent.trim())
    await expect(words.slice(1, 6)).toEqual(['Backlog', 'Priority', 'Assignee', 'Project', 'Labels'])
    await expect(words.every(Boolean)).toBe(true)
  },
}
const frames = () => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
const composerTopHolds = async (canvasElement: HTMLElement) => {
  const hero = canvasElement.querySelector('.as-hero')!
  const composer = canvasElement.querySelector('.as-hero-composer')!
  const room = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--space-10'))
  const expected = Math.max(room, window.innerHeight / 2 - 185)
  const top = composer.getBoundingClientRect().top - hero.getBoundingClientRect().top + hero.scrollTop
  await expect(Math.abs(top - expected)).toBeLessThanOrEqual(1)
}
const greetingAbove = async (canvasElement: HTMLElement) => {
  const row = (await within(canvasElement).findByRole('radiogroup', { name: 'Mode' })).getBoundingClientRect()
  const hero = canvasElement.querySelector('.as-hero')!
  const greeting = hero.querySelector('.as-greeting')!
  const above = [...hero.querySelectorAll('*')].filter(el => {
    const box = el.getBoundingClientRect()
    return box.width > 0 && box.height > 0 && box.top < row.top - 1 && !greeting.contains(el) && !el.contains(canvasElement.querySelector('.as-hero-composer'))
  })
  await expect(above.map(el => (el as SVGElement).className.baseVal ?? el.className), 'only the greeting sits above the composer').toEqual([])
  await waitFor(() => expect(getComputedStyle(greeting).opacity, 'the mark is solid, not a faint ring').toBe('1'))
  await expect(greeting.getBoundingClientRect().bottom).toBeLessThanOrEqual(row.top)
}
export const WorkHomeGreeting: Story = {
  ...page('/work'),
  name: 'Work home, only the greeting above the composer, which keeps its place',
  play: async ({ canvasElement }) => {
    await home(canvasElement)
    await greetingAbove(canvasElement)
    await composerTopHolds(canvasElement)
    const was = canvasElement.style.width
    canvasElement.style.width = '768px'
    await frames()
    try {
      await expect(canvasElement.querySelector('.as-hero')!.getBoundingClientRect().right).toBeLessThanOrEqual(769)
      await greetingAbove(canvasElement)
      await composerTopHolds(canvasElement)
    } finally { canvasElement.style.width = was }
  },
}

export const WorkHomeNoComputerNarrow = { ...page('/work', { setup: () => demoState('not_connected') }), name: 'Work home, no computer, still' }

const visibleChip = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>('.as-computer')].find(el => el.checkVisibility())!
const box = (story: { render: () => ReactNode }, width: number) => () => <div className="as-story-box" style={{ width, height: '100dvh', overflow: 'hidden' }}>{story.render()}</div>
const roomOf = (chip: Element) => chip.closest('.composer-modes-row')!.getBoundingClientRect().right - chip.getBoundingClientRect().left
const inBox = (play: (canvasElement: HTMLElement, outer: HTMLElement) => Promise<void>) => async ({ canvasElement }: { canvasElement: HTMLElement }) => {
  const outer = canvasElement.querySelector<HTMLElement>('.as-story-box')!
  try {
    await play(canvasElement, outer)
  } finally {
    outer.style.width = ''
    await frames()
  }
}

const noScrollbar = async (outer: HTMLElement, when: string) => {
  await expect(outer.scrollHeight, 'the ' + outer.style.width + ' box scrolls ' + when).toBeLessThanOrEqual(outer.clientHeight)
  const scrollers = [...outer.querySelectorAll('*')].filter(el => ['auto', 'scroll'].includes(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1)
  await expect(scrollers.map(el => el.className.toString()), 'scroll areas in the ' + outer.style.width + ' box ' + when).toEqual([])
}

const chipAt = (width: number): Story => ({
  render: box(WorkHomeNoComputerNarrow, width),
  name: 'Work home at ' + width + 'px, the Add computer chip shows its whole label or folds to its icon',
  play: async ({ canvasElement }) => {
    const outer = canvasElement.querySelector<HTMLElement>('.as-story-box')!
    try {
      const chip = await within(canvasElement).findByRole('button', { name: 'Add computer' })
      const row = chip.closest('.composer-modes-row')!
      await expect(chip.getBoundingClientRect().right).toBeLessThanOrEqual(row.getBoundingClientRect().right + 0.5)
      const words = [...chip.children].filter(el => !el.matches('.ico, svg') && el.checkVisibility())
      for (const label of words) await expect(label.scrollWidth, 'label "' + label.textContent + '" is cut').toBeLessThanOrEqual(label.clientWidth)
      if (!words.length) await expect(chip.getBoundingClientRect().width).toBeLessThanOrEqual(chip.getBoundingClientRect().height + 1)
      await noScrollbar(outer, 'at load')
      const folded = chip.classList.contains('is-folded')
      await frames()
      await expect(chip.classList.contains('is-folded'), 'the chip keeps its fold two frames later').toBe(folded)
    } finally {
      outer.style.width = ''
      await frames()
    }
  },
})

export const WorkHomeAddComputerAt360: Story = chipAt(360)
export const WorkHomeAddComputerAt390: Story = chipAt(390)
export const WorkHomeAddComputerAt420: Story = chipAt(420)

const computersNamed = (name: string) => () => update(s => ({ computers: [{ ...STUDIO, name }, THINKPAD], computer: { ...s.computer, machine: STUDIO.id } }))

const LONG_COMPUTER = 'Studio Mac mini in the back office'

export const WorkHomeLongComputerName = {
  ...page('/work', { setup: computersNamed(LONG_COMPUTER) }),
  name: 'Work home, a long computer name, still',
}

export const WorkHomeLongComputerNameHovered: Story = {
  ...WorkHomeLongComputerName,
  name: 'Work home, a long computer name with the pointer on its chip',
  play: async ({ canvasElement }) => {
    const chip = await within(canvasElement).findByRole('button', { name: 'Computer: ' + LONG_COMPUTER })
    await userEvent.hover(chip)
    await waitFor(() => expect(document.querySelector('[role=tooltip]')?.textContent).toBe(LONG_COMPUTER), { timeout: 3000 })
  },
}

export const WorkHomeLongComputerNameAt390: Story = {
  render: box(WorkHomeLongComputerName, 390),
  name: 'Work home at 390px, a cut computer name shows in full on hover',
  play: inBox(async (canvasElement, outer) => {
    const chip = await within(canvasElement).findByRole('button', { name: 'Computer: ' + LONG_COMPUTER })
    await noScrollbar(outer, 'at load')
    const row = chip.closest('.composer-modes-row')!
    await expect(chip.getBoundingClientRect().right).toBeLessThanOrEqual(row.getBoundingClientRect().right + 0.5)
    const name = chip.querySelector('.as-computer-name')!
    await expect(name.scrollWidth, 'the name is cut at 390px').toBeGreaterThan(name.clientWidth)
    await userEvent.hover(chip)
    await waitFor(() => expect(document.querySelector('[role=tooltip]')?.textContent).toBe(LONG_COMPUTER), { timeout: 3000 })
    await userEvent.unhover(chip)
  }),
}

const unfoldsWhenWidened = (from: number, to: number): Story => ({
  render: box(WorkHomeNoComputerNarrow, from),
  name: 'Work home, the folded Add computer chip unfolds when the page widens from ' + from + 'px to ' + to + 'px',
  play: inBox(async (canvasElement, outer) => {
    const folded = await within(canvasElement).findByRole('button', { name: 'Add computer' })
    await expect(folded).toHaveAttribute('aria-label', 'Add computer')
    await noScrollbar(outer, 'while folded')
    outer.style.width = to + 'px'
    await waitFor(() => expect(visibleChip(canvasElement).matches('.is-folded')).toBe(false))
    const chip = visibleChip(canvasElement)
    await expect(chip).not.toHaveAttribute('aria-label')
    await expect(chip).toHaveAccessibleName('Add computer')
    const label = chip.querySelector('.as-computer-label')!
    await expect(label.checkVisibility()).toBe(true)
    await expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth)
    await noScrollbar(outer, 'once unfolded')
  }),
})

export const WorkHomeAddComputerUnfolds: Story = unfoldsWhenWidened(390, 640)

export const WorkHomeAddComputerUnfoldsWhereItFits: Story = {
  render: box(WorkHomeNoComputerNarrow, 420),
  name: 'Work home, widening a pixel at a time, the Add computer chip unfolds where its whole label first fits',
  play: inBox(async (canvasElement, outer) => {
    await within(canvasElement).findByRole('button', { name: 'Add computer' })
    await document.fonts.ready
    await noScrollbar(outer, 'while folded')
    const rooms: [number, number][] = []
    let unfoldedAt: number | null = null
    for (let width = 420; width <= 520 && unfoldedAt === null; width++) {
      outer.style.width = width + 'px'
      await frames()
      const chip = visibleChip(canvasElement)
      rooms.push([width, roomOf(chip)])
      if (!chip.matches('.is-folded')) unfoldedAt = width
    }
    await expect(unfoldedAt, 'the chip unfolds by 520px').not.toBeNull()
    await noScrollbar(outer, 'once unfolded')
    const whole = visibleChip(canvasElement).offsetWidth
    const fits = rooms.find(([, room]) => room >= whole)![0]
    await expect(Math.abs(unfoldedAt! - fits), 'unfolds at ' + unfoldedAt + 'px, the label fits from ' + fits + 'px').toBeLessThanOrEqual(2)
  }),
}

const SHORT_COMPUTER = 'Mac mini'
const computerNamed = (name: string) => page('/work', { setup: computersNamed(name) })
export const WorkHomeShortComputerName: Story = { ...computerNamed(SHORT_COMPUTER), name: 'Work home, a short computer name, still' }

const tabsOf = (root: ParentNode) => root.querySelector<HTMLElement>('.as-hero-composer .composer-modes')!
const tabsFold = (root: ParentNode) => tabsOf(root).classList.contains('segmented-icons')
const twelveCh = (el: Element) => {
  const pen = el.ownerDocument.createElement('canvas').getContext('2d')!
  pen.font = getComputedStyle(el).font
  return pen.measureText('0'.repeat(12)).width
}

const tabsFoldAt = (id: string, computer: string, width: number): Story => ({
  ...inFrame(id, width, 'Work home at ' + width + 'px'),
  name: 'Work home at ' + width + 'px with ' + computer + ', the mode tabs fold to icons and the computer chip shows at least 12 characters or its whole name',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, (found: Document) => !!found.querySelector('.as-hero-composer .as-computer-name'))
    const chip = await within(doc.body).findByRole('button', { name: 'Computer: ' + computer })
    await waitFor(() => expect(tabsFold(doc), 'the tabs fold').toBe(true))
    await expect(doc.scrollingElement!.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(doc.scrollingElement!.clientWidth)
    const row = chip.closest('.composer-modes-row')!
    await expect(chip.getBoundingClientRect().right).toBeLessThanOrEqual(row.getBoundingClientRect().right + 0.5)
    const name = chip.querySelector('.as-computer-name')!
    if (name.scrollWidth > name.clientWidth) await expect(name.clientWidth, 'the cut name keeps 12 characters').toBeGreaterThanOrEqual(twelveCh(name) - 0.5)
    for (const tab of within(tabsOf(doc)).getAllByRole('radio')) await expect(tab.getBoundingClientRect().width).toBeGreaterThanOrEqual(24)
  },
})

const LONG_HOME = 'pages--work-home-long-computer-name'
const SHORT_HOME = 'pages--work-home-short-computer-name'
export const WorkHomeTabsFoldLongAt320: Story = tabsFoldAt(LONG_HOME, LONG_COMPUTER, 320)
export const WorkHomeTabsFoldLongAt390: Story = tabsFoldAt(LONG_HOME, LONG_COMPUTER, 390)
export const WorkHomeTabsFoldShortAt320: Story = tabsFoldAt(SHORT_HOME, SHORT_COMPUTER, 320)
export const WorkHomeTabsFoldShortAt390: Story = tabsFoldAt(SHORT_HOME, SHORT_COMPUTER, 390)

export const WorkHomeTabsWholeAt1440: Story = {
  render: box(WorkHomeLongComputerName, 1440),
  name: 'Work home at 1440px, the mode tabs keep their words next to a long computer name',
  play: inBox(async canvasElement => {
    await within(canvasElement).findByRole('button', { name: 'Computer: ' + LONG_COMPUTER })
    await frames()
    await expect(tabsFold(canvasElement), 'the tabs stay whole').toBe(false)
    for (const tab of within(tabsOf(canvasElement)).getAllByRole('radio')) {
      const label = tab.querySelector('.segment-label')!
      await expect(label.checkVisibility() && label.scrollWidth <= label.clientWidth, tab.textContent + ' shows its word').toBe(true)
    }
  }),
}

export const WorkHomeFoldedTabsNameThemselves: Story = {
  render: box(WorkHomeLongComputerName, 390),
  name: 'Work home at 390px, the folded mode tabs keep their names, show them on hover and focus, and the selected one still reads as selected',
  play: inBox(async canvasElement => {
    await within(canvasElement).findByRole('button', { name: 'Computer: ' + LONG_COMPUTER })
    await waitFor(() => expect(tabsFold(canvasElement)).toBe(true))
    const tabs = within(tabsOf(canvasElement))
    await expect(tabs.getAllByRole('radio').map(tab => tab.textContent!.trim())).toEqual(['Issue', 'Chat', 'Code'])
    const chat = tabs.getByRole('radio', { name: 'Chat' })
    await expect(chat).toHaveAttribute('aria-checked', 'true')
    await expect(chat.querySelector('.segment-label')!.getBoundingClientRect().width, 'the word is hidden but kept as the name').toBeLessThanOrEqual(1)
    const code = tabs.getByRole('radio', { name: 'Code' })
    await userEvent.hover(code)
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('Code'), { timeout: 3000 })
    await userEvent.unhover(code)
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    chat.focus()
    await userEvent.keyboard('{ArrowLeft}')
    const issue = tabs.getByRole('radio', { name: 'Issue' })
    await waitFor(() => expect(issue).toHaveFocus())
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('Issue'), { timeout: 3000 })
    await userEvent.keyboard('{ArrowRight}')
    await waitFor(() => expect(chat).toHaveAttribute('aria-checked', 'true'))
    chat.blur()
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
  }),
}

const rowWidthTo = async (outer: HTMLElement, row: Element, target: number) => {
  for (let tries = 0; tries < 6 && Math.abs(row.getBoundingClientRect().width - target) > 0.01; tries++) {
    outer.style.width = (outer.getBoundingClientRect().width + target - row.getBoundingClientRect().width) + 'px'
    await frames()
  }
  await expect(row.getBoundingClientRect().width, 'the row reaches ' + target + 'px').toBeCloseTo(target, 1)
}

export const WorkHomeTabsFoldNoFlip: Story = {
  render: box(WorkHomeLongComputerName, 1440),
  name: 'Work home, the mode tabs fold and unfold at one width from 320px to 1440px and back, with no flip a pixel either side',
  play: inBox(async (canvasElement, outer) => {
    const chip = await within(canvasElement).findByRole('button', { name: 'Computer: ' + LONG_COMPUTER })
    const row = chip.closest<HTMLElement>('.composer-modes-row')!
    await frames()
    await expect(tabsFold(canvasElement)).toBe(false)
    const name = chip.querySelector('.as-computer-name')!
    const whole = Math.min(parseFloat(getComputedStyle(chip).maxWidth), chip.offsetWidth - name.clientWidth + name.scrollWidth)
    const need = chip.getBoundingClientRect().left - row.getBoundingClientRect().left + whole
    const flips: boolean[] = []
    const watch = new MutationObserver(() => flips.push(tabsFold(canvasElement)))
    watch.observe(tabsOf(canvasElement), { attributes: true, attributeFilter: ['class'] })
    const rowTo = (target: number) => rowWidthTo(outer, row, target)
    try {
      for (const [width, folded] of [[320, true], [1440, false], [320, true]] satisfies [number, boolean][]) {
        outer.style.width = width + 'px'
        await waitFor(() => expect(tabsFold(canvasElement), 'folded at ' + width + 'px').toBe(folded))
      }
      for (const [offset, folded] of [[1, false], [0, false], [-1, true], [0, false], [1, false], [-1, true], [-1, true]] satisfies [number, boolean][]) {
        await rowTo(need + offset)
        await expect(tabsFold(canvasElement), 'folded with the row ' + offset + 'px from the fold width').toBe(folded)
        flips.length = 0
        await frames()
        await frames()
        await expect(flips, 'no flip at ' + offset + 'px').toEqual([])
      }
    } finally {
      watch.disconnect()
    }
  }),
}

export const WorkHomeTabsFoldAfterPaddingChange: Story = {
  render: box(WorkHomeLongComputerName, 1440),
  name: 'Work home, when the mode row’s padding changes while the tabs are folded, they unfold at the width the new padding needs',
  play: inBox(async (canvasElement, outer) => {
    const chip = await within(canvasElement).findByRole('button', { name: 'Computer: ' + LONG_COMPUTER })
    const row = chip.closest<HTMLElement>('.composer-modes-row')!
    await frames()
    await expect(tabsFold(canvasElement)).toBe(false)
    const name = chip.querySelector('.as-computer-name')!
    const whole = Math.min(parseFloat(getComputedStyle(chip).maxWidth), chip.offsetWidth - name.clientWidth + name.scrollWidth)
    const need = chip.getBoundingClientRect().left - row.getBoundingClientRect().left + whole
    const more = 38
    try {
      outer.style.width = '320px'
      await waitFor(() => expect(tabsFold(canvasElement), 'folded at 320px').toBe(true))
      row.style.paddingLeft = (parseFloat(getComputedStyle(row).paddingLeft) + more) + 'px'
      await frames()
      const flips: boolean[] = []
      const watch = new MutationObserver(() => flips.push(tabsFold(canvasElement)))
      watch.observe(tabsOf(canvasElement), { attributes: true, attributeFilter: ['class'] })
      for (const short of [more - 1, more / 2, 1]) {
        await rowWidthTo(outer, row, need + more - short)
        await frames()
      }
      watch.disconnect()
      await expect(flips, 'the tabs stay folded while the row is short of the width the wider padding needs').toEqual([])
      await expect(tabsFold(canvasElement)).toBe(true)
      await rowWidthTo(outer, row, need + more)
      await waitFor(() => expect(tabsFold(canvasElement), 'unfolded at the width the wider padding needs').toBe(false))
      await expect(chip.getBoundingClientRect().width, 'the chip gets its whole width once the tabs unfold').toBeGreaterThanOrEqual(whole - 0.5)
    } finally {
      row.style.paddingLeft = ''
    }
  }),
}

export const WorkHomeFoldedTabLongPress: Story = {
  ...inFrame(LONG_HOME, 390, 'Work home at 390px'),
  name: 'Work home at 390px, a long press on a folded mode tab names it above the finger and does not switch the mode',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, LONG_HOME, (found: Document) => !!found.querySelector('.as-hero-composer .as-computer-name'))
    await waitFor(() => expect(tabsFold(doc), 'the tabs fold').toBe(true))
    const tabs = within(tabsOf(doc))
    const chat = tabs.getByRole('radio', { name: 'Chat' })
    const code = tabs.getByRole('radio', { name: 'Code' })
    await expect(chat).toHaveAttribute('aria-checked', 'true')
    const user = userEvent.setup({ document: doc })
    await user.pointer({ keys: '[TouchA>]', target: code })
    const page = within(doc.body)
    await waitFor(() => expect(page.getByRole('tooltip')).toHaveTextContent('Code'), { timeout: 1500 })
    await expect(page.getByRole('tooltip').getBoundingClientRect().bottom, 'the tip sits above the finger').toBeLessThanOrEqual(code.getBoundingClientRect().top)
    await user.pointer({ keys: '[/TouchA]', target: code })
    code.click()
    await expect(chat, 'lifting the finger keeps Chat').toHaveAttribute('aria-checked', 'true')
    await expect(code).toHaveAttribute('aria-checked', 'false')
    await expect(page.getByRole('tooltip'), 'the tip stays after the finger lifts').toBeVisible()
  },
}

const THREE_AGENTS: Computer = {
  ...UBUNTU, id: 'mach_linux', name: 'Linux desktop',
  agents: [
    { id: 'claude', name: 'Claude Code', version: '2.1.347', model: null },
    { id: 'codex', name: 'Codex', version: '0.177.3', model: null, models: ['gpt-6-luna'] },
    { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null, models: ['model-one', 'model-two'] },
  ],
}
const withGrok = (path: string, computer: Computer) => page(path, { setup: () => update(s => ({ computers: [computer], computer: { ...s.computer, machine: computer.id, agent: 'grok', models: {} } })) })
const menuFits = (menu: HTMLElement) => {
  const { left, right, top, bottom } = menu.getBoundingClientRect()
  return left >= 0 && top >= 0 && right <= window.innerWidth && bottom <= window.innerHeight
}

export const GrokThreeAgents: Story = {
  ...withGrok('/work', THREE_AGENTS),
  name: 'The model menu lists three agents, and a model of Grok Build can be picked',
  play: async ({ canvasElement }) => {
    const canvas = await home(canvasElement)
    await userEvent.click(canvas.getByRole('radio', { name: 'Code' }))
    const chip = await canvas.findByRole('button', { name: 'Model: Grok Build default' })
    await expect(chip).toHaveTextContent('Grok Build default')
    await userEvent.click(chip)
    const list = await screen.findByRole('menu', { name: 'Model' })
    const menu = within(list)
    for (const name of ['Claude Code', 'Codex', 'Grok Build']) await waitFor(() => expect(menu.getByText(name, { exact: true })).toBeVisible())
    await waitFor(() => expect(menuFits(list)).toBe(true))
    await expect(menu.getByRole('menuitemradio', { name: 'Grok Build default' })).toHaveAttribute('aria-checked', 'true')
    await expect(menu.getByRole('menuitemradio', { name: 'Codex default' })).toHaveAttribute('aria-checked', 'false')
    await userEvent.click(menu.getByRole('menuitemradio', { name: 'model-two' }))
    await expect(await canvas.findByRole('button', { name: 'Model: model-two' })).toHaveTextContent('model-two')
    await expect(getState().workView?.runWith).toMatchObject({ agent: 'grok', model: 'model-two' })
  },
}

export const GrokNoModelsReported: Story = {
  ...withGrok('/work', { ...THREE_AGENTS, agents: [{ id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }] }),
  name: 'Grok Build offers only its default when the computer reports no models',
  play: async ({ canvasElement }) => {
    const canvas = await home(canvasElement)
    await userEvent.click(canvas.getByRole('radio', { name: 'Code' }))
    await userEvent.click(await canvas.findByRole('button', { name: 'Model: Grok Build default' }))
    const menu = within(await screen.findByRole('menu', { name: 'Model' }))
    await waitFor(() => expect(menu.getByRole('menuitemradio', { name: 'Grok Build default' })).toBeVisible())
    await expect(menu.getAllByRole('menuitemradio')).toHaveLength(1)
  },
}

export const GrokBuildModel: Story = {
  ...withGrok('/issue/ADV-1', THREE_AGENTS),
  name: 'The build model of an issue names Grok Build and the model it reports',
  play: async () => {
    const chip = await screen.findByRole('button', { name: 'Build model: Grok Build default' })
    await expect(chip).toHaveTextContent('Grok Build default')
    await userEvent.click(chip)
    const menu = within(await screen.findByRole('menu', { name: 'Build model' }))
    await userEvent.click(await menu.findByRole('menuitemradio', { name: 'model-one' }))
    await expect(await screen.findByRole('button', { name: 'Build model: model-one' })).toHaveTextContent('model-one')
    await expect(getState().issues.find(issue => issue.id === 'ADV-1')?.build).toMatchObject({ agent: 'grok', model: 'model-one' })
  },
}

const attached = 'Biên bản bàn giao công trình khu vực phía bắc.pdf'
const request = 'Summarize the attached file.'
const outsideLabel = () => `Choose ${anyAgent('outsideText')}`
const fileStarts: unknown[] = []
let answerSwitch: (() => void) | null = null
const fileWork = (ready: boolean, method = 'claude.ai', switching = false) => page('/work', {
  setup: () => {
    const computers = switching ? [THREE_AGENTS, { ...UBUNTU, agents: THREE_AGENTS.agents }] : [THREE_AGENTS]
    update(s => ({
      computer: { ...s.computer, machine: THREE_AGENTS.id, agent: switching ? 'codex' : 'grok', routes: {} }, computers,
      aiSources: [], hubs: [], hubUses: [],
      agentAccounts: ready ? computers.map(({ id }, index) => ({ id: index ? 'two' : 'one', agent: 'claude' as const, machine: id, method, state: 'ready' as const, source: 'claude/mark/one', label: 'Plan', plan: null, connectedAt: null, checkedAt: null, expiresAt: null })) : [],
    }))
    saveDraft('work', request)
    saveDraft(filesKey('work'), JSON.stringify([{ key: 'file', fileId: 'file', name: attached, state: 'ready' }]))
  },
  beforeEach: () => {
    fileStarts.length = 0
    scriptFiles(async () => false)
    const pending = () => new Promise<never>(() => {})
    scriptRuns({ start: input => { fileStarts.push(input); return pending() }, stop: pending, answer: pending, rerun: pending })
    scriptWillRun(async ({ pick }) => {
      if (switching && pick?.machine && !pick.source) {
        askedPick = pick
        await new Promise<void>(resolve => { answerSwitch = resolve })
      }
      return pick?.source || (switching && !pick) ? {
        chosen: { agent: 'claude', source: pick?.source ?? 'claude/mark/one', label: 'Plan', model: null, machine: pick?.machine ?? THREE_AGENTS.id, account: 'one', reason: pick ? 'picked' : 'default_agent', because: 'same_source' }, waiting: null, refused: null,
      } : { chosen: null, waiting: null, refused: { reason: 'not_held', text: `Choose ${anyAgent('outsideText')} for this work, then run it again.`, machine: null, account: null } }
    })
    return () => { answerSwitch?.(); answerSwitch = null; scriptRuns(null); scriptWillRun(null); scriptFiles(null) }
  },
})

export const NewOutsideWork: Story = {
  ...fileWork(true),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('button', { name: outsideLabel() })).toBeVisible()
    await expect(canvasElement).toHaveTextContent(`${outsideLabel()} for this work, then send it.`)
    await expect(canvasElement).not.toHaveTextContent('run it again')
  },
}

export const NewOutsideWorkPaid: Story = {
  ...fileWork(true, 'api_key'),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('button', { name: outsideLabel() })).toBeVisible()
    const cost = canvas.getByText('Charged per use.')
    await expect(cost).toBeVisible()
    await expect(cost.parentElement).toHaveTextContent(`${anyAgent('outsideText')}, API key. Charged per use.`)
  },
}

export const NewOutsideWorkPicked: Story = {
  ...fileWork(true),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: outsideLabel() }))
    await waitFor(() => expect(canvas.queryByRole('button', { name: outsideLabel() })).toBeNull())
    await expect(canvas.getByRole('textbox', { name: 'Message Legan' })).toHaveValue(request)
    await expect(canvas.getByText(attached)).toBeVisible()
    await expect(fileStarts).toEqual([])
    await userEvent.click(canvas.getByRole('button', { name: 'Start chat' }))
    await waitFor(() => expect(fileStarts).toHaveLength(1))
    await expect(fileStarts[0]).toMatchObject({ message: request, pick: { source: 'claude/mark/one' }, files: [{ fileId: 'file', name: attached }] })
  },
}

export const NewOutsideWorkOnAnotherComputer: Story = {
  ...fileWork(true, 'claude.ai', true),
  play: async ({ canvasElement }) => {
    const canvas = await home(canvasElement)
    await expect(await canvas.findByText(attached)).toBeVisible()
    await expect(await canvas.findByRole('button', { name: /^Model: Claude/ })).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Computer: Linux desktop' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Office desktop' }))
    await waitFor(() => expect(answerSwitch).not.toBeNull())
    await expect(askedPick).toEqual({ agent: 'codex', machine: UBUNTU.id, model: null })
    await expect(canvas.getByRole('button', { name: /^Model: Codex/ })).toBeVisible()
    answerSwitch!()
    const choose = await canvas.findByRole('button', { name: outsideLabel() })
    await expect(canvas.getByRole('button', { name: /^Model: Codex/ })).toBeVisible()
    await userEvent.click(choose)
    await waitFor(() => expect(canvas.queryByRole('button', { name: outsideLabel() })).toBeNull())
    await expect(canvas.getByRole('button', { name: 'Computer: Office desktop' })).toBeVisible()
    await expect(fileStarts).toEqual([])
    await userEvent.click(canvas.getByRole('button', { name: 'Start chat' }))
    await waitFor(() => expect(fileStarts).toHaveLength(1))
    await expect(fileStarts[0]).toMatchObject({ message: request, pick: { source: 'claude/mark/one', machine: UBUNTU.id }, files: [{ fileId: 'file', name: attached }] })
  },
}

export const NewWorkChosenComputerGone: Story = {
  ...fileWork(true, 'claude.ai', true),
  name: 'New chat, a computer chosen on the open page is removed before the chat starts',
  play: async ({ canvasElement }) => {
    const canvas = await home(canvasElement)
    update(s => ({ computers: [...s.computers!, STUDIO] }))
    await userEvent.click(await canvas.findByRole('button', { name: 'Computer: Linux desktop' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Office desktop' }))
    await waitFor(() => expect(answerSwitch).not.toBeNull())
    answerSwitch!()
    await userEvent.click(await canvas.findByRole('button', { name: outsideLabel() }))
    await waitFor(() => expect(canvas.queryByRole('button', { name: outsideLabel() })).toBeNull())
    await expect(canvas.getByRole('button', { name: 'Computer: Office desktop' })).toBeVisible()
    update(s => ({ computers: s.computers!.filter(c => c.id !== UBUNTU.id), agentAccounts: s.agentAccounts!.filter(a => a.machine !== UBUNTU.id) }))
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Computer: Linux desktop' })).toBeVisible())
    await expect(canvas.getByRole('textbox', { name: 'Message Legan' })).toHaveValue(request)
    await expect(canvas.getByText(attached)).toBeVisible()
    await expect(canvas.queryByRole('button', { name: outsideLabel() }), 'the account stays chosen').toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Start chat' }))
    await waitFor(() => expect(fileStarts).toHaveLength(1))
    await expect(fileStarts[0]).toMatchObject({ message: request, pick: { source: 'claude/mark/one' }, files: [{ fileId: 'file', name: attached }] })
    await expect(fileStarts[0], 'the removed computer is not asked for').not.toHaveProperty('pick.machine')
  },
}

export const NewOutsideWorkWithoutAccount: Story = {
  ...fileWork(false),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('link', { name: 'Open Router' })).toBeVisible()
    await expect(canvas.queryByRole('button', { name: outsideLabel() })).toBeNull()
  },
}

export const NewOutsideWorkAt360: Story = {
  ...inFrame('pages--new-outside-work-paid', 360, 'Choose an account on a phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--new-outside-work-paid', found => found.body.textContent!.includes('Charged per use.'))
    const col = doc.querySelector('.as-hero-col')!
    await expect(col.scrollWidth).toBeLessThanOrEqual(col.clientWidth)
  },
}

const waitsFor = (agent: 'codex' | 'grok', model: string, problem: 'unchecked' | 'signed_out', text: string) => page('/work', {
  setup: () => {
    const agents = THREE_AGENTS.agents.map(one => one.id === agent ? { id: one.id, name: one.name, version: one.version, model: null, problem } : one)
    update(s => ({
      computer: { ...s.computer, machine: THREE_AGENTS.id, agent: 'claude', models: {}, routes: {} }, computers: [{ ...THREE_AGENTS, agents }],
      agentAccounts: [], aiSources: [], hubs: [], hubUses: [], workView: { ...s.workView, runWith: { agent, model, pickedAgent: true } },
    }))
    saveDraft('work', chosenRequest)
  },
  beforeEach: () => {
    fileStarts.length = 0
    const pending = () => new Promise<never>(() => {})
    scriptRuns({ start: input => { fileStarts.push(input); return pending() }, stop: pending, answer: pending, rerun: pending })
    scriptWillRun(async ({ pick }) => ({
      chosen: { agent: pick?.agent ?? 'claude', source: null, label: null, model: pick?.model ?? null, machine: THREE_AGENTS.id, account: null, reason: pick ? 'picked' : 'default_agent', because: 'your_default' },
      waiting: pick?.agent === agent ? { cause: 'chosen_not_ready', text } : null, refused: null,
    }))
    return () => { scriptRuns(null); scriptWillRun(null) }
  },
})
const chosenRequest = 'Write a one-page summary of the client call.'
const GROK_CHECKED = 'Grok Build on “Linux desktop” isn’t ready yet. Legan is still checking it there, and then the work begins.'
const CODEX_SIGNED_OUT = 'Codex is signed out on “Linux desktop”. Run ~/.legan/bin/legan account login codex there, and the work begins.'

export const ChosenAgentBeingChecked: Story = {
  ...waitsFor('grok', 'model-one', 'unchecked', GROK_CHECKED),
  name: 'A new chat keeps the chosen agent and model while the computer checks it',
  play: async ({ canvasElement }) => {
    const canvas = await home(canvasElement)
    await expect(await canvas.findByRole('button', { name: 'Choose another agent' })).toBeVisible()
    await expect(canvas.getByText(GROK_CHECKED, { ignore: '.sr-only' })).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Model: model-one' })).toBeVisible()
  },
}

const GROK_TO_CHOOSE = 'Grok Build is ready on “Office desktop”. Choose it for this work, then send.'

export const NewGrokToChoose: Story = {
  ...page('/work', {
    setup: () => {
      update(s => ({
        computer: { ...s.computer, machine: UBUNTU.id, agent: 'claude', models: {}, routes: {} }, computers: [{ ...UBUNTU, agents: [{ id: 'grok', name: 'Grok Build', version: '1.0.121', model: null, models: ['model-one', 'model-two'] }] }],
        agentAccounts: [], aiSources: [], hubs: [], hubUses: [],
      }))
      saveDraft('work', chosenRequest)
    },
    beforeEach: () => {
      const pending = () => new Promise<never>(() => {})
      scriptRuns({ start: pending, stop: pending, answer: pending, rerun: pending })
      scriptWillRun(async ({ pick }) => ({
        chosen: { agent: pick?.agent ?? 'claude', source: null, label: null, model: null, machine: pick?.agent === 'grok' ? UBUNTU.id : null, account: null, reason: pick ? 'picked' : 'default_agent', because: null },
        waiting: pick?.agent === 'grok' ? null : { cause: 'agent_not_ready', text: GROK_TO_CHOOSE }, refused: null,
      }))
      return () => { scriptRuns(null); scriptWillRun(null) }
    },
  }),
  name: 'A new chat says to choose the only agent that is ready, then send',
  play: async ({ canvasElement }) => {
    const canvas = await home(canvasElement)
    await expect(await canvas.findByText(GROK_TO_CHOOSE, { ignore: '.sr-only' })).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Choose another agent' })).toBeVisible()
    await expect(canvas.getByRole('textbox', { name: 'Message Legan' })).toHaveValue(chosenRequest)
  },
}

export const ChosenAgentBeingCheckedSent: Story = {
  ...ChosenAgentBeingChecked,
  name: 'Send starts the agent and model on the button',
  play: async ({ canvasElement }) => {
    const canvas = await home(canvasElement)
    await expect(await canvas.findByRole('button', { name: 'Model: model-one' })).toBeVisible()
    await canvas.findByRole('button', { name: 'Choose another agent' })
    await userEvent.click(canvas.getByRole('button', { name: 'Start chat' }))
    await waitFor(() => expect(fileStarts).toHaveLength(1))
    await expect(fileStarts[0]).toMatchObject({ message: chosenRequest, agent: 'grok', model: 'model-one', pick: { agent: 'grok', model: 'model-one' } })
  },
}

export const ChosenAgentSignedOut: Story = {
  ...waitsFor('codex', 'gpt-6-luna', 'signed_out', CODEX_SIGNED_OUT),
  name: 'A new chat says when the chosen agent isn’t ready',
  play: async ({ canvasElement }) => {
    const canvas = await home(canvasElement)
    await expect(await canvas.findByRole('button', { name: 'Model: Codex not ready' })).toBeVisible()
    await expect(canvas.getByText(CODEX_SIGNED_OUT, { ignore: '.sr-only' })).toBeVisible()
  },
}

export const ChosenAgentReplacedByHand: Story = {
  ...ChosenAgentSignedOut,
  name: 'Another agent takes the work only when it is chosen',
  play: async ({ canvasElement }) => {
    const canvas = await home(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Choose another agent' }))
    const menu = within(await screen.findByRole('menu', { name: 'Model' }))
    await waitFor(() => expect(menu.getByText('Codex, not ready')).toBeVisible())
    await expect(menu.getAllByRole('menuitemradio', { checked: true }).map(row => row.textContent)).toEqual(['GPT-6 Luna'])
    await userEvent.click(menu.getByRole('menuitemradio', { name: 'Claude Opus' }))
    await expect(await canvas.findByRole('button', { name: 'Model: Claude Opus' })).toBeVisible()
    await waitFor(() => expect(canvas.queryByRole('button', { name: 'Choose another agent' })).toBeNull())
    await expect(canvas.getByRole('textbox', { name: 'Message Legan' })).toHaveValue(chosenRequest)
    await expect(fileStarts).toEqual([])
    await userEvent.click(canvas.getByRole('button', { name: 'Start chat' }))
    await waitFor(() => expect(fileStarts).toHaveLength(1))
    await expect(fileStarts[0]).toMatchObject({ message: chosenRequest, pick: { agent: 'claude', model: 'opus' } })
  },
}

export const IssueKeepsChosenAgent: Story = {
  ...waitsFor('codex', 'gpt-6-luna', 'signed_out', CODEX_SIGNED_OUT),
  ...page('/issue/ADV-1', { setup: () => update(s => ({
    computer: { ...s.computer, machine: THREE_AGENTS.id, agent: 'claude', models: {}, routes: {} },
    computers: [{ ...THREE_AGENTS, agents: THREE_AGENTS.agents.map(one => one.id === 'codex' ? { id: one.id, name: one.name, version: one.version, model: null, problem: 'signed_out' } : one) }],
    issues: s.issues.map(issue => issue.id === 'ADV-1' ? { ...issue, build: { agent: 'codex', model: 'gpt-6-luna', at: seen } } : issue),
  })) }),
  name: 'An issue keeps its chosen agent and says when it isn’t ready',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Build model: Codex not ready' }))
    const menu = within(await screen.findByRole('menu', { name: 'Build model' }))
    await waitFor(() => expect(menu.getByText('Codex, not ready')).toBeVisible())
    await expect(menu.getByRole('menuitemradio', { name: 'Claude Opus' })).toHaveAttribute('aria-checked', 'false')
  },
}

const NO_AGENT = 'Claude Code isn’t installed on your computer.'

export const NoAgentSaysWhy: Story = {
  ...page('/work', {
    setup: () => {
      update(s => ({ computer: { ...s.computer, machine: STUDIO.id, agent: 'claude', models: {}, routes: {} }, computers: [{ ...STUDIO, agents: [] }], agentAccounts: [], aiSources: [], hubs: [], hubUses: [] }))
      saveDraft('work', chosenRequest)
    },
    beforeEach: () => {
      const pending = () => new Promise<never>(() => {})
      scriptRuns({ start: pending, stop: pending, answer: pending, rerun: pending })
      scriptWillRun(async () => ({ chosen: null, waiting: null, refused: { reason: 'machine_unknown', text: 'That computer can’t use this account. Choose another computer, then send it again.', machine: null, account: null } }))
      return () => { scriptRuns(null); scriptWillRun(null) }
    },
  }),
  name: 'A new chat says on the page why Send is held when no agent is ready',
  play: async ({ canvasElement }) => {
    const canvas = await home(canvasElement)
    await expect(await canvas.findByText(NO_AGENT, { ignore: '.sr-only' })).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Start chat' })).toHaveAccessibleDescription(NO_AGENT)
    await expect(canvas.queryByRole('button', { name: 'Choose another agent' })).toBeNull()
  },
}

export const NoAgentSaysWhyAt360: Story = {
  ...inFrame('pages--no-agent-says-why', 360, 'Why Send is held on a phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--no-agent-says-why', found => found.body.textContent!.includes(NO_AGENT))
    const line = await waitFor(() => within(doc.body).getByText(NO_AGENT, { ignore: '.sr-only' }))
    const { left, right, top, bottom } = line.getBoundingClientRect()
    await expect([left >= 0, right <= 360, top >= 0, bottom <= doc.defaultView!.innerHeight]).toEqual([true, true, true, true])
  },
}

const STANDS_IN = 'Codex isn’t ready on “Linux desktop”, so this goes to Claude Code.'

export const AnotherAgentStandsIn: Story = {
  ...page('/work', {
    setup: () => {
      const agents = THREE_AGENTS.agents.map(one => one.id === 'codex' ? { id: one.id, name: one.name, version: one.version, model: null, problem: 'signed_out' as const } : one)
      update(s => ({
        computer: { ...s.computer, machine: STUDIO.id, agent: 'codex', models: {}, routes: {} }, computers: [STUDIO, { ...THREE_AGENTS, agents }],
        agentAccounts: [], aiSources: [], hubs: [], hubUses: [], workView: { ...s.workView, runWith: null as unknown as undefined },
      }))
      saveDraft('work', chosenRequest)
    },
    beforeEach: () => {
      const pending = () => new Promise<never>(() => {})
      scriptRuns({ start: pending, stop: pending, answer: pending, rerun: pending })
      scriptWillRun(async ({ pick }) => ({
        chosen: { agent: pick?.agent ?? 'codex', source: null, label: null, model: pick?.model ?? null, machine: pick?.machine ?? STUDIO.id, account: null, reason: pick ? 'picked' : 'default_agent', because: 'your_default' }, waiting: null, refused: null,
      }))
      return () => { scriptRuns(null); scriptWillRun(null) }
    },
  }),
  name: 'A new chat says which agent stands in when the usual one isn’t ready on the chosen computer',
  play: async ({ canvasElement }) => {
    const canvas = await home(canvasElement)
    await expect(await canvas.findByRole('button', { name: /^Model: Codex/ })).toBeVisible()
    await expect(canvas.queryByText(/so this goes to/)).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Computer: Studio Mac' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Linux desktop' }))
    await expect(await canvas.findByText(STANDS_IN)).toBeVisible()
    const chip = canvas.getByRole('button', { name: /^Model: Claude/ })
    await expect(chip).toBeVisible()
    const status = (one: 'online' | 'offline') => update(state => ({ computers: state.computers!.map(each => each.id === THREE_AGENTS.id ? { ...each, status: one } : each) }))
    status('offline')
    await expect(await canvas.findByText('“Linux desktop” is offline. Choose another computer.', { ignore: '.sr-only' })).toBeVisible()
    await expect(canvas.queryByText(STANDS_IN)).toBeNull()
    status('online')
    await expect(await canvas.findByText(STANDS_IN)).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: /^Model: Claude/ }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Claude Opus' }))
    await waitFor(() => expect(canvas.queryByText(STANDS_IN)).toBeNull())
    await expect(canvas.getByRole('textbox', { name: 'Message Legan' })).toHaveValue(chosenRequest)
  },
}
