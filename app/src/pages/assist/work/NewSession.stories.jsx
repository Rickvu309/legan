import { useEffect, useState } from 'react'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../../lib/store.js'
import { getRoute, navigate } from '../../../lib/router.js'
import { demoState } from '../../../lib/agent/computer.js'
import { addRun, applyEvent, createSession, isLive, latestRun } from '../../../lib/agent/agentSession.js'
import { stopWork } from '../sessions.js'
import { page, pageParameters } from '../../StoryPage.jsx'
import { api } from '../../../lib/remote/index.js'
import { WorkFiles } from '../workFiles.jsx'
import '../assist.css'
import { saveDraft } from '../drafts.js'

export default {
  title: 'Pages/Work home',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

const settled = () => Promise.all(document.getAnimations()
  .filter(a => a.effect?.getComputedTiming().iterations !== Infinity)
  .map(a => a.finished.catch(() => null)))

const home = async canvasElement => {
  const c = within(canvasElement)
  await c.findByRole('radiogroup', { name: 'Mode' })
  return c
}

export const WorkHomeCode = {
  ...page('/workbench'),
  name: 'Work home, Code',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await expect(c.queryByRole('button', { name: /^Model:/ })).toBeNull()
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    await expect(c.getByRole('button', { name: 'Model: Claude Opus' })).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Model: Claude Opus' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Sonnet' }))
    await expect(c.getByRole('button', { name: 'Model: Claude Sonnet' })).toBeVisible()
    const input = c.getByRole('textbox', { name: 'Message Legan' })
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveAttribute('placeholder', 'What should Legan work on?')
    await userEvent.type(input, 'Tidy the launch notes{Enter}')
    await waitFor(() => expect(getState().agentSessions.find(s => s.title === 'Tidy the launch notes')?.model).toBe('sonnet'))
    const { id } = getState().agentSessions.find(s => s.title === 'Tidy the launch notes')
    stopWork(id)
    await waitFor(() => expect(isLive(latestRun(getState().agentSessions.find(s => s.id === id)))).toBe(false))
  },
}

export const WorkHomeIssue = {
  ...page('/workbench'),
  name: 'Work home, issue',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Issue' }))
    const search = await screen.findByRole('textbox', { name: 'Search issues…' })
    await waitFor(() => expect(search).toHaveFocus())
    const menu = within(screen.getByRole('menu', { name: 'Issue' }))
    await waitFor(() => expect(menu.getByText('Assigned to you')).toBeVisible())
    await expect(menu.getByRole('menuitemradio', { name: /^MKT-84 Prepare the audience survey/ })).toBeVisible()
    await expect(menu.queryByRole('menuitemradio', { name: /^MKT-77 / })).toBeNull()
    await userEvent.type(search, 'webinar')
    await expect(menu.getByRole('menuitemradio', { name: /^MKT-85 / })).toHaveTextContent('Q1 webinar')
    await userEvent.keyboard('{Enter}')
    await expect(await c.findByRole('button', { name: 'Issue: MKT-85 Prepare the webinar outline' })).toBeVisible()
    await expect(c.queryByRole('button', { name: /^Project:/ })).toBeNull()
    await expect(getRoute().query.issue).toBe('MKT-85')
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveFocus())
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveAttribute('placeholder', 'Ask Legan about MKT-85…')
    await expect(c.getByRole('button', { name: 'Start chat' })).toBeDisabled()
    await userEvent.click(c.getByRole('button', { name: 'Remove MKT-85' }))
    await waitFor(() => expect(c.getByRole('button', { name: 'Issue' })).toHaveFocus())
    await expect(c.getByRole('button', { name: 'Project: Project' })).toBeVisible()
    await expect(getRoute().query.issue).toBeUndefined()
  },
}

export const WorkHomeIssueStart = {
  ...page('/workbench?issue=MKT-84'),
  name: 'Work home, start and continue an issue',
  play: async ({ canvasElement }) => {
    let c = await home(canvasElement)
    const chip = c.getByRole('button', { name: 'Issue: MKT-84 Prepare the audience survey' })
    await userEvent.hover(chip)
    const tip = await screen.findByRole('tooltip')
    await expect(tip).toHaveTextContent(/^Prepare the audience survey/)
    await waitFor(() => expect(within(tip).getByText('Q1 launch')).toBeVisible())
    await userEvent.unhover(chip)
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveValue('')
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveAttribute('placeholder', 'Add instructions for MKT-84 (optional)')
    const start = c.getByRole('button', { name: 'Start coding' })
    await expect(start).toBeEnabled()
    await userEvent.click(start)
    await waitFor(() => expect(getState().agentSessions.find(s => s.issue === 'MKT-84')).toBeTruthy())
    const { id } = getState().agentSessions.find(s => s.issue === 'MKT-84')
    await waitFor(() => expect(getRoute().path).toBe('/workbench/' + id))
    await expect(getState().issues.find(i => i.id === 'MKT-84').delegate).toBe('legan')
    stopWork(id)
    await waitFor(() => expect(isLive(latestRun(getState().agentSessions.find(s => s.id === id)))).toBe(false))
    navigate('/workbench?issue=MKT-84')
    c = await home(canvasElement)
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toBeVisible()
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveAttribute('placeholder', 'Continue MKT-84 (optional instructions)')
    await expect(c.queryByRole('button', { name: /^Model:/ })).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Continue session' }))
    await waitFor(() => expect(getRoute().path).toBe('/workbench/' + id))
    await expect(getState().agentSessions.filter(s => s.issue === 'MKT-84')).toHaveLength(1)
    stopWork(id)
    await waitFor(() => expect(isLive(latestRun(getState().agentSessions.find(s => s.id === id)))).toBe(false))
  },
}

export const WorkHomeIssueKeyboard = {
  ...page('/workbench?issue=MKT-84'),
  name: 'Work home, issue by keyboard',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const chip = c.getByRole('button', { name: 'Issue: MKT-84 Prepare the audience survey' })
    chip.focus()
    await userEvent.keyboard('{Enter}')
    const search = await screen.findByRole('textbox', { name: 'Search issues…' })
    const menu = within(screen.getByRole('menu', { name: 'Issue' }))
    await expect(menu.getByRole('menuitemradio', { name: /^MKT-84 Prepare the audience survey/ })).toHaveAttribute('aria-checked', 'true')
    await expect(menu.getByRole('menuitem', { name: 'No issue' })).toBeVisible()
    await userEvent.type(search, 'zzqx')
    await expect(menu.getByRole('menuitem', { name: 'No issues match “zzqx”' })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu', { name: 'Issue' })).toBeNull())
    c.getByRole('button', { name: 'Issue: MKT-84 Prepare the audience survey' }).focus()
    await userEvent.keyboard('{Backspace}')
    await waitFor(() => expect(c.getByRole('button', { name: 'Issue' })).toHaveFocus())
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveValue('')
  },
}

export const WorkHomeStartWithoutOpening = {
  ...page('/workbench'),
  name: 'Work home, start without opening',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const input = c.getByRole('textbox', { name: 'Message Legan' })
    await userEvent.type(input, 'Summarize the launch notes')
    await userEvent.keyboard('{Control>}{Shift>}{Enter}{/Shift}{/Control}')
    const started = await screen.findByText('Chat started')
    await expect(input).toHaveValue('')
    await expect(input).toHaveFocus()
    await expect(getRoute().path).toBe('/workbench')
    await userEvent.click(within(started.closest('.toast')).getByRole('button', { name: 'Open' }))
    await waitFor(() => expect(getRoute().path).toMatch(/^\/workbench\/.+/))
    await settled()
    await expect(getComputedStyle(canvasElement.querySelector('.wsess-item-sub.fresh')).opacity).toBe('1')
  },
}

export const WorkHomeModeByKeyboard = {
  ...page('/workbench'),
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

export const WorkHomeStopKeepsFocus = {
  ...page('/workbench'),
  name: 'Work home, stop keeps the reply focused',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), 'Summarize the launch notes{Enter}')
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

const boxOf = el => {
  const { x, y, width, height } = el.getBoundingClientRect()
  return { x, y, width, height }
}

export const WorkHomeFollowUpWhileWorking = {
  ...page('/workbench'),
  name: 'Work home, follow-up while Legan works',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), 'Summarize the launch notes{Enter}')
    const reply = await c.findByRole('textbox', { name: 'Reply' })
    await c.findByRole('button', { name: 'Stop responding' })
    const pill = reply.closest('.as-reply')
    await userEvent.type(reply, 'Use Appearance')
    const before = boxOf(pill)
    await userEvent.keyboard('{Enter}')
    const line = await c.findByText('Legan is still working.')
    await waitFor(() => expect(line).toBeVisible())
    await expect(boxOf(pill)).toEqual(before)
    await expect(line.closest('[role=status]')).toHaveClass('as-reply-held')
    await expect(reply).toHaveValue('Use Appearance')
    await expect(reply).toBeEnabled()
    await expect(reply).toHaveAccessibleDescription(/Legan is still working/)
    await userEvent.click(c.getByRole('button', { name: 'Stop Legan' }))
    await waitFor(() => expect(c.queryByText('Legan is still working.')).toBeNull())
    await expect(boxOf(pill)).toEqual(before)
    await expect(reply).toHaveFocus()
    await expect(reply).toHaveValue('Use Appearance')
    await expect(c.getByRole('button', { name: 'Send' })).toBeEnabled()
  },
}

const recordAnimate = () => {
  const made = []
  const animate = Element.prototype.animate
  Element.prototype.animate = function (keyframes, timing) {
    const animation = animate.call(this, keyframes, timing)
    made.push({ el: this, keyframes, timing })
    return animation
  }
  return { made, restore: () => { Element.prototype.animate = animate } }
}

const withReducedMotion = async run => {
  const matchMedia = window.matchMedia
  window.matchMedia = query => matchMedia.call(window, query.replace(/\(\s*prefers-reduced-motion:\s*reduce\s*\)/g, '(min-width: 0px)'))
  try {
    return await run()
  } finally {
    window.matchMedia = matchMedia
  }
}

const cssAnimations = el => el.getAnimations().filter(a => a.animationName)
const isTransform = frames => frames.some(frame => 'transform' in frame)

const sendFromHome = async (canvasElement, prompt) => {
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

const stopSession = async title => {
  const { id } = getState().agentSessions.find(s => s.title === title)
  stopWork(id)
  await waitFor(() => expect(isLive(latestRun(getState().agentSessions.find(s => s.id === id)))).toBe(false))
  return id
}

export const WorkHomeSend = {
  ...page('/workbench'),
  name: 'Work home, send',
  play: async ({ canvasElement }) => {
    const { c, reply, bubble, made } = await sendFromHome(canvasElement, 'Sort the launch checklist')
    await expect(made).toHaveLength(1)
    await expect(made[0].timing).toEqual({ duration: 250, easing: 'cubic-bezier(.165, .84, .44, 1)' })
    await expect(isTransform(made[0].keyframes)).toBe(true)
    await expect(made[0].keyframes.some(frame => 'opacity' in frame || 'scale' in frame)).toBe(false)
    await expect(cssAnimations(bubble)).toEqual([])
    await expect(cssAnimations(bubble.closest('.ses-prompt'))).toEqual([])
    const title = canvasElement.querySelector('.as-sess-title')
    await expect(getComputedStyle(title).animationName).toBe('fade')
    await expect(getComputedStyle(canvasElement.querySelector('.as-sess-name')).animationName).toBe('none')
    await expect(title.getAnimations({ subtree: true }).filter(a => isTransform(a.effect.getKeyframes()))).toEqual([])
    await expect(getComputedStyle(reply.closest('.as-sess-col.foot')).animationName).toBe('fade')
    const circle = canvasElement.querySelector('.as-circle')
    await expect(circle.getAnimations()).toEqual([])
    await expect(getComputedStyle(circle).animationName).toBe('none')
    await expect(reply).toHaveFocus()
    const id = await stopSession('Sort the launch checklist')
    navigate('/workbench')
    await home(canvasElement)
    const spy = recordAnimate()
    try {
      navigate('/workbench/' + id)
      const again = await c.findByText('Sort the launch checklist', { selector: '.ses-prompt .as-bubble' })
      await expect(spy.made.filter(m => m.el === again)).toEqual([])
      await expect(cssAnimations(again)).toEqual([])
      await expect(getComputedStyle(canvasElement.querySelector('.as-sess-title')).animationName).toBe('none')
      await expect(getComputedStyle(canvasElement.querySelector('.as-sess-col.foot')).animationName).toBe('none')
    } finally {
      spy.restore()
    }
  },
}

export const WorkHomeSendReducedMotion = {
  ...page('/workbench'),
  name: 'Work home, send with reduced motion',
  play: async ({ canvasElement }) => withReducedMotion(async () => {
    const { reply, made } = await sendFromHome(canvasElement, 'Check the launch dates')
    await expect(made).toHaveLength(1)
    await expect(made[0].keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }])
    await expect(made[0].timing.duration).toBe(150)
    await expect(getComputedStyle(canvasElement.querySelector('.as-sess-title')).animationName).toBe('fade')
    await expect(reply).toHaveFocus()
    await stopSession('Check the launch dates')
  }),
}

const minutesAgo = minutes => new Date(Date.now() - minutes * 60000).toISOString()
const runningSession = () => {
  const run = 'run-story-running'
  update(s => ({
    agentSessions: [{
      id: 'story-running', issue: null, document: null, project: null, title: 'Rename the theme section', creator: s.session.me, createdAt: minutesAgo(3), seenAt: minutesAgo(1),
      agent: 'claude', sessionId: 'story-running', plan: null, folder: 'work-story-running',
      runs: [{ id: run, state: 'running', startedAt: minutesAgo(2), agent: 'claude', model: 'sonnet' }],
      activities: [
        { id: run + '-ask', runId: run, at: minutesAgo(2), type: 'prompt', body: 'Rename the theme section in settings.' },
        { id: run + ':t1', runId: run, at: minutesAgo(2), type: 'thought', body: 'I’ll find the section title and the other settings pages that name it.' },
        { id: run + ':s1', runId: run, at: minutesAgo(1), type: 'action', action: { tool: 'Read', label: 'Read settings/Preferences.jsx', detail: '', state: 'active' } },
      ],
    }, ...s.agentSessions],
  }))
  return '/workbench/story-running'
}

export const WorkSessionFollowUpWhileRunning = {
  ...page('/workbench', { setup: runningSession }),
  name: 'Work session, follow-up while Legan works',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const reply = await c.findByRole('textbox', { name: 'Reply' })
    const pill = reply.closest('.as-reply')
    await userEvent.type(reply, 'Use Appearance')
    const before = boxOf(pill)
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(c.getByText('Legan is still working.')).toBeVisible())
    await expect(getComputedStyle(c.getByText('Legan is still working.')).animationName).toBe('fade')
    await expect(boxOf(pill)).toEqual(before)
    await expect(reply).toHaveValue('Use Appearance')
    await expect(reply).toBeEnabled()
    await waitFor(() => expect(c.getByRole('button', { name: 'Stop Legan' })).toBeVisible())
  },
}

export const WorkSessionOpenNoSend = {
  ...page('/workbench', { setup: runningSession }),
  name: 'Work session, opened with no recent send',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const bubble = await c.findByText('Rename the theme section in settings.', { selector: '.ses-prompt .as-bubble' })
    await expect(bubble.getAnimations()).toEqual([])
    await expect(bubble.closest('.ses-prompt').getAnimations()).toEqual([])
    await expect(getComputedStyle(canvasElement.querySelector('.as-sess-title')).animationName).toBe('none')
    await expect(getComputedStyle(canvasElement.querySelector('.as-sess-name')).animationName).toBe('none')
    await expect(getComputedStyle(canvasElement.querySelector('.as-sess-col.foot')).animationName).toBe('none')
    await expect(c.getByRole('textbox', { name: 'Reply' })).not.toHaveFocus()
  },
}

const pops = el => el.getAnimations().filter(a => a.animationName === 'as-pop').length

export const WorkSessionSendSwapPops = {
  ...page('/workbench', { setup: runningSession }),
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

export const WorkHomeIssueBusy = {
  ...page('/workbench?issue=MKT-84', {
    setup: () => update(s => ({ agentSessions: s.agentSessions.map(x => x.id === 'recipients' ? { ...x, issue: 'MKT-84' } : x) })),
  }),
  name: 'Work home, issue Legan is working on',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Issue: MKT-84 Prepare the audience survey' }))
    const menu = within(await screen.findByRole('menu', { name: 'Issue' }))
    await waitFor(() => expect(menu.getByText('Selected')).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    const line = c.getByText('Legan is working on MKT-84. Open it to follow along.')
    await expect(line.closest('[role=status]')).toHaveClass('as-hero-reason')
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveAccessibleDescription(/is working on MKT-84/)
    await expect(getComputedStyle(line).animationName).toBe('fade')
    const input = c.getByRole('textbox', { name: 'Message Legan' })
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveAttribute('placeholder', 'Draft a follow-up for MKT-84')
    await userEvent.type(input, 'Use the March list too{Enter}')
    await expect(input).toHaveValue('Use the March list too')
    await expect(screen.queryByText(/Send this when it finishes/)).toBeNull()
    await expect(getRoute().path).toBe('/workbench')
    await userEvent.clear(input)
    await userEvent.click(c.getByRole('button', { name: 'Open session' }))
    await waitFor(() => expect(getRoute().path).toBe('/workbench/recipients'))
  },
}

export const WorkHomeNoProjects = {
  ...page('/workbench', { fresh: true }),
  name: 'Work home, no projects',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toBeVisible()
    await expect(c.queryByRole('button', { name: /^Project/ })).toBeNull()
  },
}

export const WorkHomeReasonBelowChips = {
  ...page('/workbench?issue=MKT-84'),
  name: 'Work home, reason line arrives under the chips',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    await userEvent.click(c.getByRole('button', { name: 'Add to chat' }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: /^MKT-92 / }))
    await userEvent.keyboard('{Escape}')
    const chips = await c.findByRole('group', { name: 'Chat sources' })
    const top = chips.getBoundingClientRect().top
    update(s => ({ agentSessions: s.agentSessions.map(x => x.id === 'recipients' ? { ...x, issue: 'MKT-84' } : x) }))
    const line = await c.findByText('Legan is working on MKT-84. Open it to follow along.')
    await expect(chips.getBoundingClientRect().top).toBe(top)
    await expect(getComputedStyle(line).animationName).toBe('fade')
    await expect(chips.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  },
}

export const WorkHomeComputer = {
  ...page('/workbench'),
  name: 'Work home, this computer',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const chip = c.getByRole('button', { name: 'Tuấn’s MacBook Pro' })
    await expect(chip).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(chip)
    await expect(chip).toHaveAttribute('aria-pressed', 'true')
    await expect(c.getByRole('radio', { name: 'Code' })).toBeChecked()
    await expect(c.getByRole('button', { name: 'Start coding' })).toBeInTheDocument()
    await userEvent.click(c.getByRole('radio', { name: 'Chat' }))
    await expect(chip).toHaveAttribute('aria-pressed', 'false')
  },
}

export const WorkHomeDestinations = {
  ...page('/workbench'),
  name: 'Work home, more destinations',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'More destinations' }))
    const menu = within(await screen.findByRole('menu'))
    await waitFor(() => expect(menu.getByText('Computers')).toBeVisible())
    await expect(menu.queryByText('Code runs with')).toBeNull()
    await waitFor(() => expect(menu.getByRole('menuitem', { name: 'Add computer…' })).toBeVisible())
    await userEvent.click(menu.getByRole('menuitemradio', { name: 'Tuấn’s MacBook Pro' }))
    await expect(c.getByRole('radio', { name: 'Chat' })).toBeChecked()
    await expect(c.getByRole('button', { name: 'Tuấn’s MacBook Pro' })).toHaveAttribute('aria-pressed', 'false')
    await expect(c.getByRole('button', { name: 'Start chat' })).toBeInTheDocument()
  },
}

const seen = '2027-01-15T09:12:00.000Z'
const ready = [
  { id: 'claude', name: 'Claude Code', version: '2.1.4', model: 'sonnet' },
  { id: 'codex', name: 'Codex', version: '0.71.0', model: null },
]
const STUDIO = { id: 'mach_studio', name: 'Studio Mac', os: 'macOS 15.2', status: 'online', lastSeenAt: seen, agents: ready, runnerVersion: '0.2.0', updateAvailable: false }
const THINKPAD = { id: 'mach_thinkpad', name: 'ThinkPad', os: 'Ubuntu 24.04', status: 'offline', lastSeenAt: seen, agents: ready, runnerVersion: '0.2.0', updateAvailable: false }
const UBUNTU = {
  id: 'mach_ubuntu', name: 'ubuntu-2404-110', os: 'Ubuntu 24.04', status: 'online', lastSeenAt: seen, runnerVersion: '0.2.0', updateAvailable: false,
  agents: [ready[0], { id: 'codex', name: 'Codex', version: '0.71.0', model: null, problem: 'signed_out' }],
}

export const WorkHomeComputers = {
  ...page('/workbench', { setup: () => update({ computers: [STUDIO, THINKPAD] }) }),
  name: 'Work home, two computers',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await expect(c.getByRole('button', { name: 'Studio Mac' })).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(c.getByRole('button', { name: 'More destinations' }))
    const menu = within(await screen.findByRole('menu'))
    await expect(menu.getByRole('menuitemradio', { name: 'Studio Mac' })).toHaveAttribute('aria-checked', 'true')
    const offline = menu.getByRole('menuitemradio', { name: /^ThinkPad/ })
    await expect(offline).toHaveTextContent('Offline')
    await expect(offline).toHaveAttribute('aria-checked', 'false')
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    await expect(c.getByRole('button', { name: 'ThinkPad' })).toHaveAttribute('aria-pressed', 'false')
    await expect(c.getByRole('radio', { name: 'Chat' })).toBeChecked()
    await expect(getState().computer.machine).toBe('mach_thinkpad')
  },
}

const CLAUDE_ONLY = { ...STUDIO, id: 'mach_claude', name: 'Claude Mac', agents: [{ ...ready[0], model: null }] }

export const WorkHomeOneAgent = {
  ...page('/workbench', { setup: () => update(s => ({ computers: [CLAUDE_ONLY], computer: { ...s.computer, agent: 'codex' } })) }),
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
    await userEvent.click(menu.getByRole('menuitemradio', { name: 'Sonnet' }))
    await expect(c.getByRole('button', { name: 'Model: Claude Sonnet' })).toBeVisible()
  },
}

export const WorkHomeNoComputer = {
  ...page('/workbench', { setup: () => demoState('not_connected') }),
  name: 'Work home, no computer',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'More destinations' }))
    const menu = within(await screen.findByRole('menu'))
    await expect(menu.queryByText('Computers')).toBeNull()
    await expect(menu.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Add computer…'])
    await userEvent.keyboard('{Escape}')
    const chip = c.getByRole('button', { name: 'No computer' })
    await expect(chip).not.toHaveAttribute('aria-pressed')
    await userEvent.click(chip)
    await waitFor(() => expect(getRoute().path).toBe('/settings/agents/computer'))
  },
}

export const WorkHomeNoComputerSend = {
  ...page('/workbench', { setup: () => demoState('not_connected') }),
  name: 'Work home, no computer, send',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveAttribute('placeholder', 'What should Legan work on?')
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), 'Draft the launch FAQ{Enter}')
    await expect(await c.findByRole('button', { name: 'Connect this computer' }, { timeout: 5000 })).toBeVisible()
  },
}

let codes = 0
const pairingCode = async () => {
  codes += 1
  const code = `ABCD234${codes % 10}`
  return { code, expiresAt: new Date(Date.now() + 600_000).toISOString(), commands: { unix: `curl -fsSL https://legan.app/install.sh | LEGAN_CODE=${code} bash`, windows: `$env:LEGAN_CODE='${code}'; irm https://legan.app/install.ps1 | iex` } }
}
function WithPairing({ Story }) {
  useEffect(() => {
    const machines = api().machines
    const before = machines.pairingCode
    machines.pairingCode = pairingCode
    return () => { machines.pairingCode = before }
  }, [])
  return <Story />
}
const withPairing = [Story => <WithPairing Story={Story} />]
function OnWindows({ Story }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    Object.defineProperty(navigator, 'platform', { value: 'Win32', configurable: true })
    Object.defineProperty(navigator, 'userAgentData', { value: { platform: 'Windows' }, configurable: true })
    setReady(true)
    return () => { delete navigator.platform; delete navigator.userAgentData }
  }, [])
  return ready && <Story />
}

const openAddComputer = async (canvasElement, shell = 'Terminal', command = /LEGAN_CODE=ABCD234\d bash/) => {
  const c = await home(canvasElement)
  await userEvent.click(c.getByRole('button', { name: 'More destinations' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Add computer…' }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Add computer' }))
  await waitFor(() => expect(dialog.getByText(`Copy this command, paste it into ${shell} on that computer, and press Enter.`, { exact: false })).toBeVisible())
  await expect(await dialog.findByText(command)).toBeVisible()
  return { c, dialog }
}
const WINDOWS_COMMAND = /\$env:LEGAN_CODE='ABCD234\d'; irm https:\/\/legan\.app\/install\.ps1 \| iex/

export const WorkHomeAddComputer = {
  ...page('/workbench', { setup: () => update({ computers: [STUDIO] }) }),
  name: 'Work home, add computer',
  decorators: withPairing,
  play: async ({ canvasElement }) => {
    const { dialog } = await openAddComputer(canvasElement)
    await expect(dialog.getByRole('button', { name: 'Copy code' })).toBeVisible()
    await expect(dialog.getByText('This command works once and expires in 10 minutes.')).toBeVisible()
    await expect(dialog.getByRole('radio', { name: 'macOS or Linux' })).toBeChecked()
    await expect(dialog.queryByText(/not as administrator/)).toBeNull()
    await userEvent.click(dialog.getByRole('radio', { name: 'Windows' }))
    await expect(dialog.getByText(WINDOWS_COMMAND)).toBeVisible()
    await expect(dialog.getByText('Copy this command, paste it into PowerShell on that computer, and press Enter.', { exact: false })).toBeVisible()
    await expect(dialog.getByText('Open PowerShell normally, not as administrator. This command works once and expires in 10 minutes.')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Copy code' })).toBeVisible()
    await userEvent.click(dialog.getByRole('radio', { name: 'macOS or Linux' }))
    await expect(dialog.getByText(/curl -fsSL https:\/\/legan\.app\/install\.sh/)).toBeVisible()
  },
}

export const WorkHomeAddComputerOnWindows = {
  ...page('/workbench', { setup: () => update({ computers: [STUDIO] }) }),
  name: 'Work home, add computer on Windows',
  decorators: [...withPairing, Story => <OnWindows Story={Story} />],
  play: async ({ canvasElement }) => {
    const { dialog } = await openAddComputer(canvasElement, 'PowerShell', WINDOWS_COMMAND)
    await expect(dialog.getByRole('radio', { name: 'Windows' })).toBeChecked()
    await expect(dialog.getByText('Open PowerShell normally, not as administrator. This command works once and expires in 10 minutes.')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Copy code' })).toBeVisible()
  },
}

export const WorkHomeComputerChecking = {
  ...page('/workbench', { setup: () => update({ computers: [STUDIO] }) }),
  name: 'Work home, computer connected, checking its agents',
  decorators: withPairing,
  play: async ({ canvasElement }) => {
    const { dialog } = await openAddComputer(canvasElement)
    update(state => ({ computers: [...state.computers, { ...UBUNTU, status: 'offline', lastSeenAt: null, agents: [], runnerVersion: null }] }))
    await expect(await dialog.findByText('“ubuntu-2404-110” is connected.')).toBeVisible()
    await expect(dialog.getByText('Checking Claude Code and Codex on that computer…')).toBeVisible()
    await expect(dialog.queryByText(/is not installed/)).toBeNull()
    update(state => ({ computers: state.computers.map(c => c.id === UBUNTU.id ? UBUNTU : c) }))
    await expect(await dialog.findByText('Claude Code is ready')).toBeVisible()
    await expect(dialog.queryByText(/^Checking /)).toBeNull()
  },
}

export const WorkHomeComputerConnected = {
  ...page('/workbench', { setup: () => update({ computers: [STUDIO] }) }),
  name: 'Work home, computer connected',
  decorators: withPairing,
  play: async ({ canvasElement }) => {
    const { c, dialog } = await openAddComputer(canvasElement)
    update(state => ({ computers: [...state.computers, UBUNTU] }))
    await expect(await dialog.findByText('“ubuntu-2404-110” is connected.')).toBeVisible()
    await expect(dialog.getByText('Claude Code is ready')).toBeVisible()
    await expect(dialog.getByText(/Codex is not signed in\. On that computer, run:/)).toHaveTextContent('Codex is not signed in. On that computer, run: codex login')
    await expect(getState().computer.machine).toBe('mach_ubuntu')
    await expect(c.getByRole('button', { name: 'ubuntu-2404-110', hidden: true })).toBeInTheDocument()
    await expect(dialog.getByRole('button', { name: 'Done' })).toHaveFocus()
  },
}

const sleep = ms => new Promise(ok => setTimeout(ok, ms))
const stamp = () => new Date().toISOString()
const tipFold = canvasElement => canvasElement.querySelector('.wsess-tip')?.closest('.collapse')

const noLiveRun = () => update(s => ({
  agentSessions: s.agentSessions.map(x => isLive(latestRun(x)) ? applyEvent(x, latestRun(x).id, { type: 'done', text: 'Done.' }, stamp()) : x),
  runs: s.runs.map(r => ({ ...r, busy: false })),
  workView: { ...s.workView, tip: true, collapseRunning: false },
}))

const startRun = id => update(s => {
  const now = stamp()
  const session = addRun(createSession({ id, title: 'Count the weekly stock', now }), id + '-r', { now })
  return { agentSessions: [applyEvent(session, id + '-r', { type: 'started' }, now), ...s.agentSessions] }
})

const endRun = id => update(s => ({ agentSessions: s.agentSessions.map(x => x.id === id ? applyEvent(x, id + '-r', { type: 'done', text: 'Counted.' }, stamp()) : x) }))

async function watchTip(canvasElement) {
  await home(canvasElement)
  const fold = await waitFor(() => { const found = tipFold(canvasElement); expect(found).toBeTruthy(); return found })
  await expect(fold).not.toHaveAttribute('data-open')
  const start = performance.now()
  const seen = { openedAt: null }
  const watch = new MutationObserver(() => { if (seen.openedAt == null && fold.hasAttribute('data-open')) seen.openedAt = performance.now() - start })
  watch.observe(fold, { attributes: true, attributeFilter: ['data-open'] })
  return { fold, seen, stop: () => watch.disconnect() }
}

export const WorkTipShortRun = {
  ...page('/workbench', { setup: noLiveRun }),
  name: 'Work home, a 1 second run never opens the tip',
  play: async ({ canvasElement }) => {
    const { fold, seen, stop } = await watchTip(canvasElement)
    startRun('tip-short')
    await sleep(1000)
    endRun('tip-short')
    await sleep(3500)
    stop()
    await expect(seen.openedAt).toBeNull()
    await expect(fold).not.toHaveAttribute('data-open')
  },
}

export const WorkTipLongRun = {
  ...page('/workbench', { setup: noLiveRun }),
  name: 'Work home, a 5 second run opens the tip after 3 seconds',
  play: async ({ canvasElement }) => {
    const { fold, seen, stop } = await watchTip(canvasElement)
    startRun('tip-long')
    await sleep(5000)
    stop()
    await expect(fold).toHaveAttribute('data-open')
    await expect(seen.openedAt).toBeGreaterThanOrEqual(2900)
    endRun('tip-long')
  },
}

export const WorkTipOpen = {
  ...page('/workbench', { setup: noLiveRun }),
  name: 'Work home, the tip open while a run is live',
  play: async ({ canvasElement }) => {
    const { fold, stop } = await watchTip(canvasElement)
    stop()
    startRun('tip-open')
    await waitFor(() => expect(fold).toHaveAttribute('data-open'), { timeout: 5000 })
  },
}

const LONG_NAME = 'Quarterly launch plan with every regional appendix, the signed vendor agreements and the final pricing review notes, version 12.pdf'
const MANY_FILES = [
  { key: 'a', name: 'launch-notes.md', state: 'uploading', progress: 7 },
  { key: 'b', name: 'launch-notes.md', state: 'uploading', progress: 42 },
  { key: 'c', name: LONG_NAME, state: 'uploading', progress: 63 },
  { key: 'd', name: 'budget.xlsx', state: 'failed', error: 'The upload failed.' },
  ...Array.from({ length: 16 }, (_, i) => ({ key: `f${i}`, name: `appendix-${i + 1}.pdf`, state: 'ready', text: 'ok' })),
]

export const WorkHomeManyFiles = {
  name: 'Work home, many files',
  render: () => <div className="as-hero-col" style={{ margin: '40px auto' }}><WorkFiles files={MANY_FILES} onRemove={() => {}} /></div>,
  play: async ({ canvasElement }) => {
    const row = within(canvasElement).getByRole('group', { name: 'Attached files' })
    await expect(row).toHaveClass('scroll-fade')
    const chips = [...row.querySelectorAll('.reslink')]
    await expect(chips).toHaveLength(20)
    const style = getComputedStyle(row)
    const contentTop = row.getBoundingClientRect().top + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop)
    await expect(Math.abs(chips[0].getBoundingClientRect().top - contentTop)).toBeLessThanOrEqual(0.5)
    await expect(Math.abs(chips[0].getBoundingClientRect().width - chips[1].getBoundingClientRect().width)).toBeLessThanOrEqual(0.5)
    const long = chips[2]
    await expect(long.querySelector('.reslink-sub').getBoundingClientRect().right).toBeLessThanOrEqual(long.getBoundingClientRect().right)
    await expect(long.querySelector('.reslink-sub')).toHaveTextContent('Uploading 63%')
    const probe = document.createElement('span')
    probe.style.color = 'var(--error-text)'
    row.append(probe)
    await expect(getComputedStyle(chips[3].querySelector('.reslink-sub')).color).toBe(getComputedStyle(probe).color)
    probe.remove()
  },
}

const settledStyle = async (el, prop, not) => {
  await waitFor(() => expect(getComputedStyle(el)[prop]).not.toBe(not))
  return getComputedStyle(el)[prop]
}

export const WorkHomeFocusShows = {
  ...page('/workbench'),
  name: 'Work home, the card shows focus',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const input = c.getByRole('textbox', { name: 'Message Legan' })
    const card = input.closest('.composer-card')
    input.blur()
    await waitFor(() => expect(input).not.toHaveFocus())
    const style = getComputedStyle(card)
    await expect(style.transitionProperty).toBe('box-shadow, border-color')
    await expect(style.transitionDuration).toBe('0.15s, 0.15s')
    await expect(style.transitionTimingFunction).toBe('cubic-bezier(0.23, 1, 0.32, 1), cubic-bezier(0.23, 1, 0.32, 1)')
    await new Promise(resolve => setTimeout(resolve, 200))
    const blurred = { shadow: style.boxShadow, border: style.borderColor }
    await userEvent.click(input)
    await expect(await settledStyle(card, 'boxShadow', blurred.shadow)).not.toBe(blurred.shadow)
    await expect(await settledStyle(card, 'borderColor', blurred.border)).not.toBe(blurred.border)
  },
}

export const WorkHomeReplyShowsFocus = {
  ...page('/workbench'),
  name: 'Work home, the reply shows focus',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), 'Summarize the launch notes{Enter}')
    const reply = await c.findByRole('textbox', { name: 'Reply' })
    const pill = reply.closest('.as-reply')
    reply.blur()
    const style = getComputedStyle(pill)
    await expect(style.transitionTimingFunction).toBe('cubic-bezier(0.23, 1, 0.32, 1)')
    await new Promise(resolve => setTimeout(resolve, 200))
    const blurred = style.boxShadow
    await userEvent.click(reply)
    await expect(await settledStyle(pill, 'boxShadow', blurred)).not.toBe(blurred)
  },
}

export const WorkHomeDropFile = {
  ...page('/workbench'),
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
    await expect(getRoute().path).toBe('/workbench')
  },
}

const rectOf = el => {
  const { x, y, width, height } = el.getBoundingClientRect()
  return { x, y, width, height }
}
const DROP_DRAFT = 'Summarize the attached contracts and flag every renewal date'
const withDropDraft = { setup: () => saveDraft('work', DROP_DRAFT) }
const dropParts = async canvasElement => {
  const c = await home(canvasElement)
  const input = c.getByRole('textbox', { name: 'Message Legan' })
  await expect(input).toHaveValue(DROP_DRAFT)
  const col = input.closest('.as-hero-col')
  const parts = { modes: c.getByRole('radiogroup', { name: 'Mode' }), card: input.closest('.composer-card'), input }
  return { col, parts }
}
function Dropping({ Story }) {
  useEffect(() => {
    const mark = setInterval(() => {
      const col = document.querySelector('.as-hero-col')
      if (!col) return
      col.dataset.drop = 'true'
      clearInterval(mark)
    }, 20)
    return () => clearInterval(mark)
  }, [])
  return <Story />
}

export const WorkHomeDropRest = {
  ...page('/workbench', withDropDraft),
  name: 'Work home, a draft before a drop',
  play: async ({ canvasElement }) => {
    const { col } = await dropParts(canvasElement)
    await expect(col).not.toHaveAttribute('data-drop')
  },
}

export const WorkHomeDropState = {
  ...page('/workbench', withDropDraft),
  decorators: [Story => <Dropping Story={Story} />],
  name: 'Work home, files dragged over the card',
  play: async ({ canvasElement }) => {
    const { col, parts } = await dropParts(canvasElement)
    const card = parts.card
    await waitFor(() => expect(getComputedStyle(card, '::after').opacity).toBe('1'))
    await expect(getComputedStyle(card, '::after').content).toBe('"Drop files to add them"')
    const over = Object.fromEntries(Object.entries(parts).map(([k, el]) => [k, rectOf(el)]))
    delete col.dataset.drop
    for (const [k, el] of Object.entries(parts)) await expect(rectOf(el)).toEqual(over[k])
    col.dataset.drop = 'true'
  },
}

const listOf = value => value.split(/,\s*(?![^(]*\))/)

export const WorkChatSuggestMotion = {
  name: 'Work chat, Start this task motion',
  render: () => <div style={{ padding: 40 }} />,
  play: async ({ canvasElement }) => {
    const button = document.createElement('button')
    button.className = 'as-suggest'
    button.textContent = 'Start this task'
    canvasElement.firstElementChild.append(button)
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

const leftOf = el => el.getBoundingClientRect().left
function InCode({ Story }) {
  useEffect(() => {
    const pick = setInterval(() => {
      const code = [...document.querySelectorAll('[role=radio]')].find(r => r.textContent.trim() === 'Code')
      if (!code) return
      if (code.getAttribute('aria-checked') !== 'true') code.click()
      clearInterval(pick)
    }, 20)
    return () => clearInterval(pick)
  }, [])
  return <Story />
}
const inCode = [Story => <InCode Story={Story} />]

export const WorkHomeAgentsChecking = {
  ...page('/workbench', { setup: () => update({ computers: [{ ...STUDIO, lastSeenAt: null, agents: [] }] }) }),
  name: 'Work home, checking the computer’s agents',
  decorators: inCode,
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const checking = await c.findByRole('button', { name: 'Checking agents…' })
    await expect(checking).toBeDisabled()
    const project = c.getByRole('button', { name: /^Project/ })
    const left = leftOf(project)
    update({ computers: [STUDIO] })
    await c.findByRole('button', { name: /^Model: / })
    await expect(leftOf(project)).toBe(left)
  },
}

export const WorkHomeNoAgentReady = {
  ...page('/workbench', { setup: () => update({ computers: [{ ...STUDIO, agents: [] }] }) }),
  name: 'Work home, no agent ready',
  decorators: inCode,
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'No agent ready' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Set up an agent…' }))
    await waitFor(() => expect(getRoute().path).toBe('/settings/agents/computer'))
  },
}

const manyIssues = () => update(s => {
  const base = s.issues.find(i => i.id === 'MKT-84')
  const extra = Array.from({ length: 300 }, (_, n) => ({ ...base, id: `MKT-${1000 + n}`, number: 1000 + n, title: `Check launch region ${n + 1}`, assignee: n % 3 ? null : s.session.me }))
  return { issues: [...s.issues, ...extra] }
})

export const WorkHomeManyIssues = {
  ...page('/workbench', { setup: manyIssues }),
  name: 'Work home, 300 more issues in the pickers',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Issue' }))
    const menu = within(await screen.findByRole('menu', { name: 'Issue' }))
    const radios = () => menu.queryAllByRole('menuitemradio')
    await waitFor(() => expect(radios().length).toBeGreaterThan(0))
    await expect(radios().length).toBeLessThanOrEqual(56)
    await expect(menu.getByRole('menuitem', { name: 'Type to search all issues' })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.type(screen.getByRole('textbox', { name: 'Search issues…' }), 'launch region')
    await waitFor(() => expect(radios()).toHaveLength(50))
    await expect(menu.getByRole('menuitem', { name: 'Showing 50 of 300. Type to narrow.' })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.type(screen.getByRole('textbox', { name: 'Search issues…' }), ' 299')
    await waitFor(() => expect(radios()).toHaveLength(1))
    await expect(menu.queryByRole('menuitem', { name: /^Showing / })).toBeNull()
    await userEvent.keyboard('{Enter}')
    await expect(await c.findByRole('button', { name: 'Issue: MKT-1298 Check launch region 299' })).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Issue: MKT-1298 Check launch region 299' }))
    const again = within(await screen.findByRole('menu', { name: 'Issue' }))
    await expect(again.getByRole('menuitemradio', { name: /^MKT-1298 / })).toHaveAttribute('aria-checked', 'true')
    await userEvent.keyboard('{Escape}')
    await userEvent.click(c.getByRole('button', { name: 'Add to chat' }))
    const attach = await screen.findByRole('menu')
    await waitFor(() => expect(within(attach).queryAllByRole('menuitemcheckbox').length).toBeGreaterThan(0))
    await expect(within(attach).queryAllByRole('menuitemcheckbox').length).toBeLessThanOrEqual(60)
    await expect(within(attach).getByRole('menuitem', { name: /^Showing 30 of \d+\. Type to narrow\.$/ })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.type(screen.getByRole('textbox', { name: 'Add to chat…' }), 'region 299')
    await waitFor(() => expect(within(attach).getAllByRole('menuitemcheckbox')).toHaveLength(1))
  },
}

function OpensIssueMenu({ Story }) {
  useEffect(() => {
    const open = setInterval(() => {
      const button = [...document.querySelectorAll('button[aria-haspopup=menu]')].find(b => b.getAttribute('aria-label') === 'Issue')
      if (!button) return
      button.click()
      clearInterval(open)
    }, 20)
    return () => clearInterval(open)
  }, [])
  return <Story />
}

export const WorkHomeManyIssuesMenu = {
  ...page('/workbench', { setup: manyIssues }),
  decorators: [Story => <OpensIssueMenu Story={Story} />],
  name: 'Work home, the issue menu with 300 more issues',
  play: async () => {
    const menu = within(await screen.findByRole('menu', { name: 'Issue' }))
    await waitFor(() => expect(menu.getByText('Other issues')).toBeVisible())
    await expect(menu.queryAllByRole('menuitemradio').length).toBeLessThanOrEqual(56)
  },
}

function SearchesIssueMenu({ Story }) {
  useEffect(() => {
    const step = setInterval(() => {
      const search = document.querySelector('input[aria-label="Search issues…"], input[placeholder="Search issues…"]')
      const cut = [...document.querySelectorAll('[role=menuitem]')].find(item => item.textContent.startsWith('Showing '))
      if (cut) {
        cut.scrollIntoView({ block: 'end' })
        clearInterval(step)
        return
      }
      if (search) {
        if (search.value !== 'launch region') {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, 'launch region')
          search.dispatchEvent(new Event('input', { bubbles: true }))
        }
        return
      }
      const button = [...document.querySelectorAll('button[aria-haspopup=menu]')].find(b => b.getAttribute('aria-label') === 'Issue')
      if (button && button.getAttribute('aria-expanded') !== 'true') button.click()
    }, 20)
    return () => clearInterval(step)
  }, [])
  return <Story />
}

export const WorkHomeIssueSearchCut = {
  ...page('/workbench', { setup: manyIssues }),
  decorators: [Story => <SearchesIssueMenu Story={Story} />],
  name: 'Work home, an issue search with more matches than it shows',
  play: async () => {
    const menu = within(await screen.findByRole('menu', { name: 'Issue' }))
    await waitFor(() => expect(menu.getByRole('menuitem', { name: 'Showing 50 of 300. Type to narrow.' })).toBeInTheDocument())
  },
}
