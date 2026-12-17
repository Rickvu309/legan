import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../lib/store.js'
import { getRoute } from '../../lib/router.js'
import { newRun, patchRun } from './runs.js'
import { page, pageParameters } from '../StoryPage.jsx'

export default {
  title: 'Pages/Work session',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

const ago = minutes => new Date(Date.now() - minutes * 60000).toISOString()
const step = (runId, n, label, detail = '', state = 'done') => ({ id: `${runId}:s${n}`, runId, at: ago(30), type: 'action', action: { tool: 'Read', label, detail, state } })
const said = (runId, n, body, type = 'thought') => ({ id: `${runId}:t${n}`, runId, at: ago(30), type, body })

function codeSession({ live = false, stopped = false, runs = 1, withDocument = false } = {}) {
  const id = 'story-theme'
  const first = 'run-story-1'
  const activities = [
    { id: first + '-ask', runId: first, at: ago(42), type: 'prompt', body: 'Add a dark theme toggle to the settings page, and keep the choice after a reload.' },
    said(first, 1, 'I’ll find where the settings page reads its preferences, then add the toggle next to the language picker.'),
    step(first, 1, 'Looked for files', 'src/**/settings*'),
    step(first, 2, 'Read settings/Preferences.jsx'),
    step(first, 3, 'Searched files for “prefers-color-scheme”', '*.css'),
    said(first, 2, 'The theme already follows the system setting. I’ll store the choice in the preferences, so a reload keeps it.'),
    step(first, 4, 'Edited settings/Preferences.jsx'),
    step(first, 5, 'Edited lib/theme.js', '', 'failed'),
    step(first, 6, 'Edited lib/theme.js'),
    step(first, 7, 'Wrote notes/theme.md', '18 lines'),
    { id: first + '-end', runId: first, at: ago(31), type: 'response', body: 'The settings page has a **Theme** toggle now: System, Light or Dark.\n\nThe choice is saved with your preferences, so it stays after a reload. I left notes on the change in `notes/theme.md`.' },
  ]
  const list = [{ id: first, state: 'done', startedAt: ago(42), endedAt: ago(31), agent: 'claude', model: 'sonnet' }]
  for (let i = 2; i <= runs; i++) {
    const run = `run-story-${i}`
    const last = i === runs
    const state = last && live ? 'running' : last && stopped ? 'stopped' : 'done'
    list.push({ id: run, state, startedAt: ago(30 - i), ...(state !== 'running' && { endedAt: ago(29 - i) }), agent: 'claude', model: 'sonnet' })
    activities.push(
      { id: run + '-ask', runId: run, at: ago(30 - i), type: 'prompt', body: i === 2 ? 'Use the word Appearance for the section, like the rest of settings.' : `Check the toggle again, pass ${i}.` },
      said(run, 1, 'I’ll rename the section and check the other settings pages use the same word.'),
      step(run, 1, 'Searched files for “Appearance”', 'src/pages/settings'),
      step(run, 2, 'Edited settings/Preferences.jsx', '', last && live ? 'active' : 'done'),
    )
    if (state === 'done') activities.push({ id: run + '-end', runId: run, at: ago(29 - i), type: 'response', body: 'The section is called **Appearance** now, as on the other settings pages.' })
    if (state === 'stopped') activities.push({ id: run + '-end', runId: run, at: ago(29 - i), type: 'response', signal: 'stop', body: 'Stopped before finishing.' })
  }
  update(s => ({
    agentSessions: [{
      id, issue: null, document: withDocument ? s.documents.find(d => d.kind !== 'deck')?.id ?? null : null, project: null, title: 'Add a dark theme toggle', creator: s.session.me, createdAt: ago(42), seenAt: ago(1),
      agent: 'claude', sessionId: 'story-theme', plan: null, folder: 'work-story-theme', runs: list, activities,
    }, ...s.agentSessions],
  }))
  return '/workbench/' + id
}

function chat() {
  const id = newRun({ prompt: 'Which issues are blocking the Q1 launch email?' })
  patchRun(id, {
    messages: [
      { id: 'story-m1', role: 'user', text: 'Which issues are blocking the Q1 launch email?', time: '9:12 AM' },
      {
        id: 'story-m2', role: 'agent', worked: 6, text: 'MKT-1, Draft the Q1 launch email, is in review and due Jan 15. Nothing else blocks it.',
        cites: [{ kind: 'issue', id: 'MKT-1', label: 'MKT-1', to: '/issue/MKT-1' }],
        steps: [{ title: 'Searched your work', detail: '“Which issues are blocking the Q1…”' }, { title: 'Looked at issues', detail: 'MKT-1' }],
      },
    ],
  })
  return '/workbench/' + id
}

export const SessionFinished = { ...page('/workbench', { setup: () => codeSession() }), name: 'Session finished' }
export const SessionFollowUp = { ...page('/workbench', { setup: () => codeSession({ runs: 2 }) }), name: 'Session with a follow-up' }
export const SessionRunning = { ...page('/workbench', { setup: () => codeSession({ runs: 2, live: true }) }), name: 'Session running' }
export const SessionStopped = { ...page('/workbench', { setup: () => codeSession({ runs: 2, stopped: true }) }), name: 'Session stopped' }
export const SessionNeedsInput = { ...page('/workbench/brief'), name: 'Session needs input' }
export const SessionWithDocument = {
  ...page('/workbench', { setup: () => codeSession({ withDocument: true }) }),
  name: 'Session with its document',
  play: async () => {
    const doc = getState().documents.find(d => d.kind !== 'deck')
    const section = within(await screen.findByRole('region', { name: 'Document' }))
    const link = section.getByRole('button', { name: new RegExp(doc.title) })
    await waitFor(() => expect(link).toBeVisible())
    await userEvent.click(link)
    await waitFor(() => expect(getRoute().path).toBe('/document/' + doc.id))
  },
}
export const SessionLong = { ...page('/workbench', { setup: () => codeSession({ runs: 6 }) }), name: 'Long session' }
export const ChatAnswered = { ...page('/workbench', { setup: chat }), name: 'Chat answered' }
