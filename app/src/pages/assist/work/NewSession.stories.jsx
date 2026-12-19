import { useEffect, useState } from 'react'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../../lib/store.js'
import { getRoute, navigate } from '../../../lib/router.js'
import { demoState } from '../../../lib/agent/computer.js'
import { applyEvent, isLive, latestRun } from '../../../lib/agent/agentSession.js'
import { stopWork } from '../sessions.js'
import { page, pageParameters } from '../../StoryPage.jsx'
import { api } from '../../../lib/remote/index.js'
import { WorkFiles } from '../workFiles.jsx'
import '../assist.css'
import { saveDraft } from '../drafts.js'
import { holdAnswers } from '../chat.jsx'

export default {
  title: 'Pages/Work home',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

const settled = () => Promise.all(document.getAnimations()
  .filter(a => a.effect?.getComputedTiming().iterations !== Infinity)
  .map(a => a.finished.catch(() => null)))

const whileWorking = () => {
  holdAnswers(true)
  return () => holdAnswers(false)
}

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
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    await expect(c.getByRole('button', { name: 'Model: Claude Opus' })).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Model: Claude Opus' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Claude Sonnet' }))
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

const issueChip = (c, name) => c.getByRole('button', { name: `Remove ${name}` }).closest('.reslink')

export const WorkHomeIssue = {
  ...page('/workbench'),
  name: 'Work home, link an issue from the add menu',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Add to chat' }))
    const search = await screen.findByRole('textbox', { name: 'Add to chat…' })
    const menu = within(screen.getByRole('menu', { name: 'Add to chat' }))
    await waitFor(() => expect(menu.getByText('Issues')).toBeVisible())
    await waitFor(() => expect(menu.getByText('Documents')).toBeVisible())
    await userEvent.type(search, 'webinar')
    await userEvent.click(menu.getByRole('menuitemcheckbox', { name: /^MKT-85 / }))
    await userEvent.keyboard('{Escape}')
    const chip = issueChip(c, 'MKT-85 Prepare the webinar outline')
    await expect(chip.closest('.composer-card')).toBeTruthy()
    await expect(getRoute().query.issue).toBe('MKT-85')
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveAttribute('placeholder', 'Ask Legan about MKT-85…')
    await expect(c.getByRole('button', { name: 'Start chat' })).toBeDisabled()
    await userEvent.click(c.getByRole('button', { name: /^Project:/ }))
    const project = within(await screen.findByRole('menu', { name: 'Project' }))
    await waitFor(() => expect(project.getByText('MKT-85 sets the project.')).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await userEvent.click(c.getByRole('button', { name: 'Remove MKT-85 Prepare the webinar outline' }))
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveFocus())
    await expect(c.getByRole('button', { name: 'Project: none' })).toBeVisible()
    await expect(getRoute().query.issue).toBeUndefined()
  },
}

export const WorkHomeIssueStart = {
  ...page('/workbench?issue=MKT-84'),
  name: 'Work home, start and continue an issue',
  play: async ({ canvasElement }) => {
    let c = await home(canvasElement)
    await expect(issueChip(c, 'MKT-84 Prepare the audience survey')).not.toHaveTextContent('Q1 launch')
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
    await userEvent.click(c.getByRole('button', { name: /^Model: .+, kept by MKT-84$/ }))
    await waitFor(() => expect(within(screen.getByRole('menu', { name: 'Model' })).getByText('MKT-84 keeps the model it started with.')).toBeVisible())
    await userEvent.keyboard('{Escape}')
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
    c.getByRole('button', { name: 'Add to chat' }).focus()
    await userEvent.keyboard('{Enter}')
    const search = await screen.findByRole('textbox', { name: 'Add to chat…' })
    const menu = within(screen.getByRole('menu', { name: 'Add to chat' }))
    await expect(menu.getByRole('menuitemcheckbox', { name: /^MKT-84 Prepare the audience survey/ })).toHaveAttribute('aria-checked', 'true')
    await userEvent.type(search, 'zzqx')
    await expect(menu.queryAllByRole('menuitemcheckbox')).toEqual([])
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu', { name: 'Add to chat' })).toBeNull())
    c.getByRole('button', { name: 'Remove MKT-84 Prepare the audience survey' }).focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveFocus())
    await expect(c.queryByRole('button', { name: /^Remove MKT-84/ })).toBeNull()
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
  beforeEach: whileWorking,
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
  beforeEach: whileWorking,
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
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveAccessibleDescription('Legan is working on MKT-84. Open it to follow along.')
    await expect(c.getByRole('button', { name: 'Open session' })).toHaveAccessibleDescription(/^Legan is working on MKT-84/)
    await expect(c.queryByText('Legan is working on MKT-84. Open it to follow along.', { ignore: '.sr-only' })).toBeNull()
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
    await userEvent.click(c.getByRole('button', { name: 'Project: none' }))
    const menu = within(await screen.findByRole('menu', { name: 'Project' }))
    await waitFor(() => expect(menu.getByText('No projects yet.')).toBeVisible())
    await expect(menu.getAllByRole('menuitem').map(i => i.textContent.trim())).toEqual(['New project…'])
  },
}

export const WorkHomeComputer = {
  ...page('/workbench'),
  name: 'Work home, this computer',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const chip = c.getByRole('button', { name: 'Computer: Tuấn’s MacBook Pro' })
    await expect(chip).not.toHaveAttribute('aria-pressed')
    await expect(c.getByRole('radio', { name: 'Chat' })).toBeChecked()
    await userEvent.click(chip)
    await expect(chip).toHaveAttribute('aria-expanded', 'true')
    await expect(c.getByRole('radio', { name: 'Chat' })).toBeChecked()
  },
}

export const WorkHomeDestinations = {
  ...page('/workbench'),
  name: 'Work home, the computer picker open',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await expect(c.queryByRole('button', { name: 'More destinations' })).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Computer: Tuấn’s MacBook Pro' }))
    const menu = within(await screen.findByRole('menu', { name: 'Computer' }))
    await expect(menu.getByRole('menuitemradio', { name: 'Tuấn’s MacBook Pro' })).toHaveAttribute('aria-checked', 'true')
    await waitFor(() => expect(menu.getByRole('menuitem', { name: 'Add computer…' })).toBeVisible())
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
    await userEvent.click(c.getByRole('button', { name: 'Computer: Studio Mac' }))
    const menu = within(await screen.findByRole('menu', { name: 'Computer' }))
    await expect(menu.getByRole('menuitemradio', { name: 'Studio Mac' })).toHaveAttribute('aria-checked', 'true')
    const offline = menu.getByRole('menuitemradio', { name: /^ThinkPad/ })
    await expect(offline).toHaveTextContent('Offline')
    await expect(offline).toHaveAttribute('aria-checked', 'false')
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    await expect(c.getByRole('button', { name: 'Computer: ThinkPad, offline' })).toBeVisible()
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
    await userEvent.click(menu.getByRole('menuitemradio', { name: 'Claude Sonnet' }))
    await expect(c.getByRole('button', { name: 'Model: Claude Sonnet' })).toBeVisible()
  },
}

export const WorkHomeNoComputer = {
  ...page('/workbench', { setup: () => demoState('not_connected') }),
  name: 'Work home, no computer on this device',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await expect(c.queryByRole('button', { name: 'More destinations' })).toBeNull()
    const chip = c.getByRole('button', { name: 'Add computer' })
    await expect(chip).not.toHaveAttribute('aria-haspopup')
    await userEvent.click(chip)
    await waitFor(() => expect(getRoute().path).toBe('/settings/agents/computer'))
  },
}

export const WorkHomeNoComputerSend = {
  ...page('/workbench', { setup: () => demoState('not_connected') }),
  name: 'Work home, no computer on this device, send',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveAttribute('placeholder', 'What should Legan work on?')
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), 'Draft the launch FAQ{Enter}')
    await waitFor(() => expect(getRoute().path).toBe('/settings/agents/computer'))
    await expect(getState().agentSessions.some(s => s.title === 'Draft the launch FAQ')).toBe(false)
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

const COPY_COMMAND = /^Copy command: /
const openAddComputer = async (canvasElement, command = /LEGAN_CODE=ABCD234\d bash/) => {
  const c = await home(canvasElement)
  await userEvent.click(c.getByRole('button', { name: /^Computer: / }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Add computer…' }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Add computer' }))
  await waitFor(() => expect(dialog.getByRole('button', { name: COPY_COMMAND })).toHaveAccessibleName(command))
  await waitFor(() => expect(dialog.getByRole('button', { name: COPY_COMMAND })).toBeVisible())
  return { c, dialog }
}
const statusWith = (dialog, text) => dialog.getAllByRole('status').find(el => el.textContent.includes(text))
const WINDOWS_COMMAND = /\$env:LEGAN_CODE='ABCD234\d'; irm https:\/\/legan\.app\/install\.ps1 \| iex/

export const WorkHomeAddComputer = {
  ...page('/workbench', { setup: () => update({ computers: [STUDIO] }) }),
  name: 'Work home, add computer',
  decorators: withPairing,
  play: async ({ canvasElement }) => {
    const { dialog } = await openAddComputer(canvasElement)
    await expect(dialog.getByRole('radio', { name: 'macOS / Linux' })).toBeChecked()
    await expect(statusWith(dialog, 'Waiting for your computer…')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Done' })).toBeVisible()
    await userEvent.click(dialog.getByRole('radio', { name: 'Windows' }))
    await waitFor(() => expect(dialog.getByRole('button', { name: COPY_COMMAND })).toHaveAccessibleName(WINDOWS_COMMAND))
    await userEvent.click(dialog.getByRole('radio', { name: 'macOS / Linux' }))
    await waitFor(() => expect(dialog.getByRole('button', { name: COPY_COMMAND })).toHaveAccessibleName(/curl -fsSL https:\/\/legan\.app\/install\.sh/))
  },
}

export const WorkHomeAddComputerOnWindows = {
  ...page('/workbench', { setup: () => update({ computers: [STUDIO] }) }),
  name: 'Work home, add computer on Windows',
  decorators: [...withPairing, Story => <OnWindows Story={Story} />],
  play: async ({ canvasElement }) => {
    const { dialog } = await openAddComputer(canvasElement, WINDOWS_COMMAND)
    await expect(dialog.getByRole('radio', { name: 'Windows' })).toBeChecked()
    await expect(dialog.getByRole('radio', { name: 'macOS / Linux' })).not.toBeChecked()
  },
}

export const WorkHomeComputerChecking = {
  ...page('/workbench', { setup: () => update({ computers: [STUDIO] }) }),
  name: 'Work home, computer connected, checking its agents',
  decorators: withPairing,
  play: async ({ canvasElement }) => {
    const { c, dialog } = await openAddComputer(canvasElement)
    update(state => ({ computers: [...state.computers, { ...UBUNTU, status: 'offline', lastSeenAt: null, agents: [], runnerVersion: null }] }))
    await waitFor(() => expect(getState().computer.machine).toBe('mach_ubuntu'))
    await expect(await c.findByRole('button', { name: 'Computer: ubuntu-2404-110, checking', hidden: true })).toBeInTheDocument()
    await waitFor(() => expect(statusWith(dialog, 'Connected')).toBeVisible())
    await expect(within(statusWith(dialog, 'Connected')).getByText('ubuntu-2404-110')).toBeVisible()
    await waitFor(() => expect(dialog.getByText('Checking Claude Code and Codex on that computer…')).toBeVisible())
    update(state => ({ computers: state.computers.map(m => m.id === UBUNTU.id ? UBUNTU : m) }))
    await expect(await c.findByRole('button', { name: 'Computer: ubuntu-2404-110', hidden: true })).toBeInTheDocument()
    await waitFor(() => expect(dialog.getByText('Claude Code is ready.')).toBeVisible())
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
    await waitFor(() => expect(statusWith(dialog, 'Connected')).toBeVisible())
    await expect(within(statusWith(dialog, 'Connected')).getByText('ubuntu-2404-110')).toBeVisible()
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Copy codex login' })).toBeVisible())
    await expect(dialog.queryByText(/Expires in/)).toBeNull()
    await waitFor(() => expect(getState().computer.machine).toBe('mach_ubuntu'))
    await expect(c.getByRole('button', { name: 'Computer: ubuntu-2404-110', hidden: true })).toBeInTheDocument()
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Done' })).toHaveFocus())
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
    const checking = await c.findByRole('button', { name: 'Model: checking agents' })
    await expect(checking).toBeEnabled()
    await expect(c.getByRole('button', { name: 'Computer: Studio Mac, checking' })).toBeVisible()
    await userEvent.click(checking)
    await waitFor(() => expect(within(screen.getByRole('menu', { name: 'Model' })).getByText('Checking Claude Code and Codex on “Studio Mac”…')).toBeVisible())
    await userEvent.keyboard('{Escape}')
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
  decorators: [...withPairing, ...inCode],
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Model: no agent ready' }))
    await waitFor(() => expect(within(screen.getByRole('menu', { name: 'Model' })).getByText('No agent is ready on “Studio Mac”.')).toBeVisible())
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Set up an agent…' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Add computer' })).toBeVisible())
    await expect(getRoute().path).toBe('/workbench')
  },
}

const manyIssues = () => update(s => {
  const base = s.issues.find(i => i.id === 'MKT-84')
  const extra = Array.from({ length: 300 }, (_, n) => ({ ...base, id: `MKT-${1000 + n}`, number: 1000 + n, title: `Check launch region ${n + 1}`, assignee: n % 3 ? null : s.session.me }))
  return { issues: [...s.issues, ...extra] }
})

export const WorkHomeManyIssues = {
  ...page('/workbench', { setup: manyIssues }),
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
    await expect(issueChip(c, 'MKT-1298 Check launch region 299')).toBeVisible()
    await expect(getRoute().query.issue).toBe('MKT-1298')
  },
}

function OpensAddMenu({ Story }) {
  useEffect(() => {
    const open = setInterval(() => {
      const button = document.querySelector('button[aria-label="Add to chat"]')
      if (!button) return
      if (button.getAttribute('aria-expanded') !== 'true') button.click()
      clearInterval(open)
    }, 20)
    return () => clearInterval(open)
  }, [])
  return <Story />
}

export const WorkHomeAddMenu = {
  ...page('/workbench', { setup: manyIssues }),
  decorators: [Story => <OpensAddMenu Story={Story} />],
  name: 'Work home, the add menu open with its Issues section',
  play: async () => {
    const menu = within(await screen.findByRole('menu', { name: 'Add to chat' }))
    await waitFor(() => expect(menu.getByText('Issues')).toBeVisible())
    await waitFor(() => expect(menu.getByText('Documents')).toBeVisible())
  },
}

function SearchesAddMenu({ Story }) {
  useEffect(() => {
    const step = setInterval(() => {
      const search = document.querySelector('input[aria-label="Add to chat…"]')
      const cut = [...document.querySelectorAll('[role=menuitem]')].find(item => item.textContent.startsWith('Showing ') && item.textContent.includes('300'))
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
      const button = document.querySelector('button[aria-label="Add to chat"]')
      if (button && button.getAttribute('aria-expanded') !== 'true') button.click()
    }, 20)
    return () => clearInterval(step)
  }, [])
  return <Story />
}

export const WorkHomeIssueSearchCut = {
  ...page('/workbench', { setup: manyIssues }),
  decorators: [Story => <SearchesAddMenu Story={Story} />],
  name: 'Work home, an issue search with more matches than it shows',
  play: async () => {
    const menu = within(await screen.findByRole('menu', { name: 'Add to chat' }))
    await waitFor(() => expect(menu.getByRole('menuitem', { name: 'Showing 30 of 300. Type to narrow.' })).toBeInTheDocument())
  },
}

const dockChips = canvasElement => [...canvasElement.querySelectorAll('.as-hero-composer .composer-left button')]
  .map(b => (b.getAttribute('aria-label') || b.textContent).split(':')[0].trim())
const pickMode = async (c, name) => {
  await userEvent.click(c.getByRole('radio', { name }))
  await waitFor(() => expect(c.getByRole('radio', { name })).toBeChecked())
}

export const WorkHomeDockSameChips = {
  ...page('/workbench', { setup: () => update({ computers: [STUDIO] }) }),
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
    await waitFor(() => expect(c.getByRole('button', { name: /^Computer: Studio Mac, offline/ })).toBeVisible())
    await expect(await read()).toEqual(online)
  },
}

const menuItems = () => ['menuitem', 'menuitemradio', 'menuitemcheckbox'].flatMap(role => within(screen.getByRole('menu')).queryAllByRole(role))
const rowMenus = canvasElement => [...canvasElement.querySelectorAll('.composer-modes-row [aria-haspopup=menu]')]

export const WorkHomeNoOneItemMenu = {
  ...page('/workbench', { setup: () => update({ computers: [] }) }),
  name: 'Work home, no menu in the tab row opens with one item',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await expect(c.queryByRole('button', { name: 'More destinations' })).toBeNull()
    update({ computers: [STUDIO] })
    const chip = await c.findByRole('button', { name: /^Computer: Studio Mac/ })
    await expect(rowMenus(canvasElement)).toEqual([chip])
    await userEvent.click(chip)
    await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(2))
    await expect(c.queryByRole('button', { name: 'More destinations' })).toBeNull()
  },
}

const textAfter = (col, card) => {
  const walk = document.createTreeWalker(col, NodeFilter.SHOW_TEXT)
  const found = []
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    if (node.textContent.trim() && !card.contains(node) && card.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) found.push(node.textContent.trim())
  }
  return found
}

export const WorkHomeNothingUnderCard = {
  ...page('/workbench?issue=MKT-84', {
    setup: () => update(s => ({ agentSessions: s.agentSessions.map(x => x.id === 'recipients' ? { ...x, issue: 'MKT-84' } : x) })),
  }),
  name: 'Work home, nothing sits under the card',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await pickMode(c, 'Code')
    await userEvent.click(c.getByRole('button', { name: 'Add to chat' }))
    await userEvent.click((await screen.findAllByRole('menuitemcheckbox'))[0])
    await userEvent.keyboard('{Escape}')
    const input = c.getByRole('textbox', { name: 'Message Legan' })
    await expect(input).toHaveAccessibleDescription(/is working on MKT-84/)
    const card = input.closest('.composer-card')
    await expect(textAfter(input.closest('.as-hero-col'), card)).toEqual([])
    await expect(card).toContainElement(c.getByRole('group', { name: /Chat sources/ }))
  },
}

export const WorkHomeNoComputerEnter = {
  ...page('/workbench', { setup: () => update({ computers: [] }) }),
  name: 'Work home, Enter with no computer opens Add computer and keeps the draft',
  decorators: withPairing,
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await pickMode(c, 'Code')
    const input = c.getByRole('textbox', { name: 'Message Legan' })
    const send = c.getByRole('button', { name: 'Start coding' })
    await userEvent.type(input, 'Draft the launch FAQ')
    await expect(send).toHaveAccessibleDescription(/computer/i)
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Add computer' })).toBeVisible())
    await expect(getRoute().path).toBe('/workbench')
    await expect(getState().agentSessions.some(s => s.title === 'Draft the launch FAQ')).toBe(false)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add computer' })).toBeNull())
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveValue('Draft the launch FAQ')
  },
}

const backInDraft = async (c, draft) => {
  const dialog = within(await screen.findByRole('dialog', { name: 'Add computer' }))
  update(state => ({ computers: [...state.computers, UBUNTU] }))
  await waitFor(() => expect(dialog.getByRole('button', { name: 'Done' })).toHaveFocus())
  await userEvent.click(dialog.getByRole('button', { name: 'Done' }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add computer' })).toBeNull())
  const input = c.getByRole('textbox', { name: 'Message Legan' })
  await waitFor(() => expect(input).toHaveFocus())
  await expect([input.value, input.selectionStart, input.selectionEnd]).toEqual([draft, draft.length, draft.length])
  await expect(c.getByRole('radio', { name: 'Code' })).toBeChecked()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(getRoute().path).toMatch(/^\/workbench\/.+/))
}

export const WorkHomeDoneBackToDraft = {
  ...page('/workbench', { setup: () => update({ computers: [] }) }),
  name: 'Work home, Done in Add computer returns to the draft and Enter sends it',
  decorators: withPairing,
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await pickMode(c, 'Code')
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), 'Sort the launch checklist')
    await userEvent.click(c.getByRole('button', { name: 'Add computer' }))
    await backInDraft(c, 'Sort the launch checklist')
  },
}

export const WorkHomeNoComputerEnterThenSend = {
  ...page('/workbench', { setup: () => update({ computers: [] }) }),
  name: 'Work home, Enter with no computer, pair, Done, then Enter sends',
  decorators: withPairing,
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await pickMode(c, 'Code')
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), 'Draft the launch FAQ{Enter}')
    await backInDraft(c, 'Draft the launch FAQ')
  },
}

export const WorkHomeTabs = {
  ...page('/workbench'),
  name: 'Work home, Issue, Chat and Code tabs',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const tabs = within(c.getByRole('radiogroup', { name: 'Mode' })).getAllByRole('radio')
    await expect(tabs.map(t => t.textContent.trim())).toEqual(['Issue', 'Chat', 'Code'])
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), 'Fix the launch banner')
    await userEvent.click(c.getByRole('radio', { name: 'Issue' }))
    const form = within(await c.findByRole('group', { name: 'New issue' }))
    await expect(form.getByRole('textbox', { name: 'Issue title' })).toHaveValue('Fix the launch banner')
    await expect(form.getByRole('textbox', { name: 'Description' })).toBeVisible()
    await expect(form.getByRole('button', { name: 'Create issue' })).toBeVisible()
    await userEvent.click(c.getByRole('radio', { name: 'Chat' }))
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveValue('Fix the launch banner')
  },
}

export const WorkHomeTabsHoldHeight = {
  ...page('/workbench'),
  name: 'Work home, the card holds one height across tabs',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const chat = () => c.getByRole('textbox', { name: 'Message Legan' }).closest('.composer-card').offsetHeight
    const start = chat()
    await userEvent.click(c.getByRole('radio', { name: 'Issue' }))
    const issue = (await c.findByRole('group', { name: 'New issue' })).offsetHeight
    await userEvent.click(c.getByRole('radio', { name: 'Chat' }))
    const back = chat()
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    await expect([issue, back, chat()]).toEqual([start, start, start])
  },
}

export const WorkHomeChatModelShort = {
  ...page('/workbench'),
  name: 'Work home, Chat model chip shows the short name',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const chip = c.getByRole('button', { name: /^Model: Claude Opus/ })
    await expect(chip).toHaveTextContent(/^\s*Opus\s*$/)
  },
}

export const WorkHomeOneOnline = {
  ...page('/workbench', { setup: () => update({ computers: [STUDIO] }) }),
  name: 'Work home, one computer online',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const chip = c.getByRole('button', { name: 'Computer: Studio Mac' })
    await expect(chip.querySelector('.as-computer-dot')).toBeNull()
    await expect(c.getByRole('radio', { name: 'Chat' })).toBeChecked()
    await expect(c.getByRole('button', { name: 'Start chat' })).not.toHaveAccessibleDescription()
  },
}

const modelChip = c => c.getByRole('button', { name: /^Model: / })

export const WorkHomeNoComputerModel = {
  ...page('/workbench', { setup: () => update({ computers: [] }) }),
  name: 'Work home, Code with no computer names the model it will use',
  decorators: withPairing,
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await pickMode(c, 'Code')
    await expect(modelChip(c).textContent.trim()).toBe('Opus')
    await expect(modelChip(c)).toHaveAccessibleName('Model: Claude Opus')
  },
}

export const WorkHomeNoComputerNoModel = {
  ...page('/workbench', { setup: () => update(s => ({ computers: [], computer: { ...s.computer, models: {} } })) }),
  name: 'Work home, Code with no computer and no model known names the agent',
  decorators: withPairing,
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await pickMode(c, 'Code')
    await expect(modelChip(c).textContent.trim()).toBe('Claude Code')
    await expect(modelChip(c)).toHaveAccessibleName('Model: Claude Code')
  },
}

export const WorkHomeNoComputerChip = {
  ...page('/workbench', { setup: () => update({ computers: [] }) }),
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

export const WorkHomeOneOffline = {
  ...page('/workbench', { setup: () => update({ computers: [THINKPAD] }) }),
  name: 'Work home, one computer offline',
  decorators: withPairing,
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const chip = c.getByRole('button', { name: 'Computer: ThinkPad, offline' })
    await expect(chip.querySelector('.as-computer-dot')).toHaveAttribute('data-state', 'offline')
    await pickMode(c, 'Code')
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), 'Sort the launch checklist')
    await expect(c.getByRole('button', { name: 'Start coding' })).toHaveAccessibleDescription('“ThinkPad” is offline. Wake it, or start Legan on it again.')
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(getRoute().path).toBe('/settings/agents/computer'))
    await expect(screen.queryByRole('dialog', { name: 'Add computer' })).toBeNull()
  },
}

export const WorkHomeOfflineChooseAnother = {
  ...page('/workbench', { setup: () => update(s => ({ computers: [THINKPAD, STUDIO], computer: { ...s.computer, machine: THINKPAD.id } })) }),
  name: 'Work home, offline computer with another one online',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await pickMode(c, 'Code')
    await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), 'Sort the launch checklist{Enter}')
    const menu = within(await screen.findByRole('menu', { name: 'Computer' }))
    await userEvent.click(menu.getByRole('menuitemradio', { name: 'Studio Mac' }))
    await expect(c.getByRole('button', { name: 'Computer: Studio Mac' })).toBeVisible()
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveValue('Sort the launch checklist')
  },
}

export const WorkHomeCodeTab = {
  ...page('/workbench', { setup: () => update({ computers: [STUDIO] }) }),
  decorators: inCode,
  name: 'Work home, Code tab',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await waitFor(() => expect(c.getByRole('radio', { name: 'Code' })).toBeChecked())
    await expect(dockChips(canvasElement)).toEqual(['Model', 'Project'])
  },
}

function InIssue({ Story }) {
  useEffect(() => {
    const pick = setInterval(() => {
      const tab = [...document.querySelectorAll('[role=radio]')].find(r => r.textContent.trim() === 'Issue')
      if (!tab) return
      if (tab.getAttribute('aria-checked') !== 'true') tab.click()
      clearInterval(pick)
    }, 20)
    return () => clearInterval(pick)
  }, [])
  return <Story />
}

export const WorkHomeIssueTab = {
  ...page('/workbench', { setup: () => update({ computers: [STUDIO] }) }),
  decorators: [Story => <InIssue Story={Story} />],
  name: 'Work home, Issue tab',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const form = within(await c.findByRole('group', { name: 'New issue' }))
    await expect(form.getByRole('textbox', { name: 'Issue title' })).toHaveFocus()
    await expect(c.getByRole('button', { name: 'Computer: Studio Mac' })).toBeVisible()
  },
}

export const WorkHomeIssueCreate = {
  ...page('/workbench'),
  name: 'Work home, create an issue from the Issue tab',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await pickMode(c, 'Issue')
    const form = within(await c.findByRole('group', { name: 'New issue' }))
    await userEvent.type(form.getByRole('textbox', { name: 'Issue title' }), 'Check the launch banner')
    await userEvent.click(form.getByRole('button', { name: 'Create issue' }))
    const made = getState().issues.find(i => i.title === 'Check the launch banner')
    await expect(made).toBeTruthy()
    const toast = await screen.findByText(`${made.id} created`)
    await expect(getRoute().path).toBe('/workbench')
    await expect(getState().issueDrafts?.[made.team]).toBeUndefined()
    const fresh = within(await c.findByRole('group', { name: 'New issue' }))
    await waitFor(() => expect(fresh.getByRole('textbox', { name: 'Issue title' })).toHaveValue(''))
    await userEvent.click(within(toast.closest('.toast')).getByRole('button', { name: 'View' }))
    await waitFor(() => expect(getRoute().path).toBe('/issue/' + made.id))
  },
}

export const WorkHomeLinkedIssue = {
  ...page('/workbench?issue=MKT-84'),
  name: 'Work home, a linked issue on the card',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const chip = issueChip(c, 'MKT-84 Prepare the audience survey')
    await expect(chip.closest('.composer-card')).toBeTruthy()
    await expect(dockChips(canvasElement)).toEqual(['Model', 'Project'])
  },
}

export const WorkHomeIssueChipWords = {
  ...page('/workbench'),
  decorators: [Story => <InIssue Story={Story} />],
  name: 'Work home, every issue chip says what it is',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const form = within(await c.findByRole('group', { name: 'New issue' }))
    const more = form.getAllByRole('button', { name: 'More actions' })
    await expect(more).toHaveLength(1)
    const words = within(more[0].closest('.ni-chips')).getAllByRole('button')
      .filter(b => !['More actions', 'Attach file', 'More create options'].includes(b.getAttribute('aria-label')))
      .map(b => b.textContent.trim())
    await expect(words.slice(1, 6)).toEqual(['Backlog', 'Priority', 'Assignee', 'Project', 'Labels'])
    await expect(words.every(Boolean)).toBe(true)
  },
}
const frames = () => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
const composerTopHolds = async canvasElement => {
  const hero = canvasElement.querySelector('.as-hero')
  const composer = canvasElement.querySelector('.as-hero-composer')
  const room = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--space-10'))
  const expected = Math.max(room, window.innerHeight / 2 - 185)
  const top = composer.getBoundingClientRect().top - hero.getBoundingClientRect().top + hero.scrollTop
  await expect(Math.abs(top - expected)).toBeLessThanOrEqual(1)
}
const nothingAbove = async canvasElement => {
  const row = (await within(canvasElement).findByRole('radiogroup', { name: 'Mode' })).getBoundingClientRect()
  const hero = canvasElement.querySelector('.as-hero')
  const above = [...hero.querySelectorAll('*')].filter(el => {
    const box = el.getBoundingClientRect()
    return box.width > 0 && box.height > 0 && box.top < row.top - 1 && !el.contains(canvasElement.querySelector('.as-hero-composer'))
  })
  await expect(above.map(el => el.className.baseVal ?? el.className)).toEqual([])
}
export const WorkHomeNoMark = {
  ...page('/workbench'),
  name: 'Work home, nothing above the composer',
  play: async ({ canvasElement }) => {
    await home(canvasElement)
    await nothingAbove(canvasElement)
    await composerTopHolds(canvasElement)
    const was = canvasElement.style.width
    canvasElement.style.width = '768px'
    await frames()
    try {
      await expect(canvasElement.querySelector('.as-hero').getBoundingClientRect().right).toBeLessThanOrEqual(769)
      await nothingAbove(canvasElement)
      await composerTopHolds(canvasElement)
    } finally { canvasElement.style.width = was }
  },
}

export const WorkHomeNoComputerNarrow = { ...page('/workbench', { setup: () => demoState('not_connected') }), name: 'Work home, no computer, still' }

const chipAt = width => ({
  render: () => <div style={{ width, height: 640, overflow: 'hidden' }}>{WorkHomeNoComputerNarrow.render()}</div>,
  name: 'Work home at ' + width + 'px, the Add computer chip shows its whole label or folds to its icon',
  play: async ({ canvasElement }) => {
    const chip = await within(canvasElement).findByRole('button', { name: 'Add computer' })
    const row = chip.closest('.composer-modes-row')
    await expect(chip.getBoundingClientRect().right).toBeLessThanOrEqual(row.getBoundingClientRect().right + 0.5)
    const words = [...chip.children].filter(el => !el.matches('.ico, svg') && el.checkVisibility())
    for (const label of words) await expect(label.scrollWidth, 'label "' + label.textContent + '" is cut').toBeLessThanOrEqual(label.clientWidth)
    if (!words.length) await expect(chip.getBoundingClientRect().width).toBeLessThanOrEqual(chip.getBoundingClientRect().height + 1)
    const folded = chip.classList.contains('is-folded')
    await frames()
    await expect(chip.classList.contains('is-folded'), 'the chip keeps its fold two frames later').toBe(folded)
  },
})

export const WorkHomeAddComputerAt360 = chipAt(360)
export const WorkHomeAddComputerAt390 = chipAt(390)
export const WorkHomeAddComputerAt420 = chipAt(420)

const LONG_COMPUTER = 'Studio Mac mini in the back office'

export const WorkHomeLongComputerName = {
  ...page('/workbench', { setup: () => update(s => ({ computer: { ...s.computer, name: LONG_COMPUTER }, ...(s.computers && { computers: s.computers.map(c => ({ ...c, name: LONG_COMPUTER })) }) })) }),
  name: 'Work home, a long computer name, still',
}

const frameDoc = async (canvasElement, ready) => {
  const frame = canvasElement.querySelector('iframe')
  const doc = await waitFor(() => {
    const found = frame.contentDocument
    expect(found && ready(found), 'chip in the frame').toBeTruthy()
    return found
  }, { timeout: 8000 })
  return [frame, doc]
}
const visibleChip = doc => [...doc.querySelectorAll('.as-computer')].find(el => el.checkVisibility())

export const WorkHomeLongComputerNameAt390 = {
  render: () => <iframe title="Work home at 390px" src="iframe.html?id=pages--work-home-long-computer-name&viewMode=story" style={{ display: 'block', width: 390, height: 640, border: 0 }} />,
  name: 'Work home at 390px, a cut computer name shows in full on hover',
  play: async ({ canvasElement }) => {
    const [, doc] = await frameDoc(canvasElement, visibleChip)
    const chip = visibleChip(doc)
    await expect(chip).toHaveAccessibleName('Computer: ' + LONG_COMPUTER)
    const row = chip.closest('.composer-modes-row')
    await expect(chip.getBoundingClientRect().right).toBeLessThanOrEqual(row.getBoundingClientRect().right + 0.5)
    const name = chip.querySelector('.as-computer-name')
    await expect(name.scrollWidth, 'the name is cut at 390px').toBeGreaterThan(name.clientWidth)
    chip.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: doc.body }))
    await waitFor(() => expect(doc.querySelector('[role=tooltip]')?.textContent).toBe(LONG_COMPUTER), { timeout: 3000 })
  },
}

export const WorkHomeAddComputerUnfolds = {
  render: () => <iframe title="Work home, from 390px to 640px" src="iframe.html?id=pages--work-home-no-computer-narrow&viewMode=story" style={{ display: 'block', width: 390, height: 640, border: 0 }} />,
  name: 'Work home, the folded Add computer chip unfolds when the page widens',
  play: async ({ canvasElement }) => {
    const [frame, doc] = await frameDoc(canvasElement, found => visibleChip(found)?.matches('.is-folded'))
    await expect(visibleChip(doc)).toHaveAttribute('aria-label', 'Add computer')
    frame.style.width = '640px'
    await waitFor(() => expect(visibleChip(doc).matches('.is-folded')).toBe(false))
    const chip = visibleChip(doc)
    await expect(chip).not.toHaveAttribute('aria-label')
    await expect(chip).toHaveAccessibleName('Add computer')
    const label = chip.querySelector('.as-computer-label')
    await expect(label.checkVisibility()).toBe(true)
    await expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth)
  },
}

const diagRead = (box, tag) => {
  const c = [...box.querySelectorAll('.as-computer')].find(el => el.checkVisibility())
  const L = el => el ? Math.round(el.getBoundingClientRect().left - box.getBoundingClientRect().left) + '-' + Math.round(el.getBoundingClientRect().right - box.getBoundingClientRect().left) : 'none'
  const hero = box.querySelector('.as-hero')
  const sc = [...box.querySelectorAll('*')].filter(el => el.scrollHeight > el.clientHeight + 1 && ['auto', 'scroll'].includes(getComputedStyle(el).overflowY)).map(el => el.className.toString().split(' ')[0] + ':' + (el.offsetWidth - el.clientWidth) + 'sb:' + el.scrollHeight + '/' + el.clientHeight)
  return tag + ' ' + (c.classList.contains('is-folded') ? 'F' : 'U') + ' chip=' + L(c) + ' row=' + L(c.closest('.composer-modes-row')) + ' composer=' + L(c.closest('.composer')) + ' col=' + L(box.querySelector('.as-hero-col')) + ' hero=' + L(hero) + ' heroSB=' + (hero.offsetWidth - hero.clientWidth) + ' scrollers=' + sc.join(',')
}
const diagBox = (w, to) => ({
  render: () => <div className="diag-box" style={{ width: w, height: 640, overflow: 'hidden' }}>{WorkHomeNoComputerNarrow.render()}</div>,
  play: async ({ canvasElement }) => {
    const box = canvasElement.querySelector('.diag-box')
    await within(canvasElement).findByRole('button', { name: 'Add computer' })
    await document.fonts.ready
    await frames()
    const out = [diagRead(box, 'at' + w)]
    if (to) { box.style.width = to + 'px'; await frames(); await frames(); out.push(diagRead(box, 'to' + to)) }
    throw new Error('DIAG ' + out.join(' ;; '))
  },
})
const diagSweep = {
  render: () => <div className="diag-box" style={{ width: 420, height: 640, overflow: 'hidden' }}>{WorkHomeNoComputerNarrow.render()}</div>,
  play: async ({ canvasElement }) => {
    const box = canvasElement.querySelector('.diag-box')
    await within(canvasElement).findByRole('button', { name: 'Add computer' })
    await document.fonts.ready
    await frames()
    const out = []
    for (let w = 420; w <= 480; w += 1) {
      box.style.width = w + 'px'
      await frames(); await frames()
      const c = [...box.querySelectorAll('.as-computer')].find(el => el.checkVisibility())
      const row = c.closest('.composer-modes-row')
      out.push(w + (c.classList.contains('is-folded') ? 'F' : 'U') + ' row' + row.clientWidth + ' room' + Math.round(row.getBoundingClientRect().right - c.getBoundingClientRect().left))
      if (!c.classList.contains('is-folded')) break
    }
    throw new Error('DIAG widen ' + out.slice(-6).join(' ; '))
  },
}
const diagFresh = w => ({
  render: () => <div className="diag-box" style={{ width: w, height: 640, overflow: 'hidden' }}>{WorkHomeNoComputerNarrow.render()}</div>,
  play: async ({ canvasElement }) => {
    const box = canvasElement.querySelector('.diag-box')
    await within(canvasElement).findByRole('button', { name: 'Add computer' })
    await document.fonts.ready
    await frames(); await frames()
    const c = [...box.querySelectorAll('.as-computer')].find(el => el.checkVisibility())
    const row = c.closest('.composer-modes-row')
    throw new Error('DIAG fresh ' + w + (c.classList.contains('is-folded') ? 'F' : 'U') + ' row' + row.clientWidth + ' room' + Math.round(row.getBoundingClientRect().right - c.getBoundingClientRect().left) + (c.classList.contains('is-folded') ? '' : ' whole' + c.offsetWidth))
  },
})
export const DiagSweep = diagSweep
export const DiagFresh440 = diagFresh(440)
export const DiagFresh442 = diagFresh(442)
export const DiagFresh444 = diagFresh(444)
export const DiagFresh446 = diagFresh(446)
export const DiagFresh448 = diagFresh(448)
export const DiagFresh450 = diagFresh(450)
export const DiagFresh452 = diagFresh(452)
export const DiagFresh454 = diagFresh(454)
export const DiagFresh456 = diagFresh(456)
export const DiagFresh458 = diagFresh(458)
export const DiagFresh460 = diagFresh(460)
