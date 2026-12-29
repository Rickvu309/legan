import type { Meta, StoryObj } from '@storybook/react-vite'
import type { AgentId, AgentRun, AgentSession, Doc, DocumentVersion, RunState, SessionActivity } from '../../../../shared/index.ts'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../lib/store.ts'
import { scriptLive } from '../../lib/remote/testing/liveScript.ts'
import { foldEvents } from '../../lib/remote/testing/live.ts'
import { expectNoReplay } from '../../design-system/testing/motion.ts'
import { page, pageParameters } from '../StoryPage.tsx'

export default {
  title: 'Pages/Work session hosted',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj
type RunEvent = Parameters<typeof foldEvents>[1][number]

const ID = 'story-live'
const RUN = 'run-story-live'
const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()
const prompt = { id: 'req-story-live', requestId: 'req-story-live', runId: RUN, at: ago(60), type: 'prompt', body: 'Sum the budget and tell me the total.' } satisfies SessionActivity

function feed() {
  const all: RunEvent[] = []
  return {
    api: { runs: { events: async (runId: string, after: number) => ({ events: all.filter(e => e.seq > after), lastSeq: all.length }) } },
    push(...events: Record<string, unknown>[]) {
      for (const event of events) all.push({ seq: all.length + 1, at: ago(0), ...event })
      update(s => ({ agentRuns: s.agentRuns!.map(r => (r.id === RUN ? { ...r, events: all.length } : r)) }))
    },
    record(changes: Partial<AgentRun>) {
      update(s => ({ agentRuns: s.agentRuns!.map(r => (r.id === RUN ? { ...r, ...changes } : r)) }))
    },
    stored(state: RunState = 'running') {
      update(s => ({
        agentSessions: s.agentSessions.map(x => x.id === ID
          ? { ...x, runs: x.runs.map(r => ({ ...r, state, ...(state !== 'running' && { endedAt: ago(0) }) })), activities: [prompt, ...foldEvents(RUN, all).activities] }
          : x),
        agentRuns: s.agentRuns!.map(r => (r.id === RUN ? { ...r, state } : r)),
      }))
    },
  }
}

let server: ReturnType<typeof feed> | null = null

function hostedRun(agent: AgentId = 'claude', model = 'sonnet') {
  server = feed()
  scriptLive({ api: server.api })
  update(s => ({
    remote: { status: 'live' },
    agentRuns: [{ id: RUN, session: ID, state: 'running', agent, events: 0 } as AgentRun],
    agentSessions: [{
      id: ID, issue: null, document: null, project: null, title: 'Sum the budget', creator: s.session.me, createdAt: ago(60), seenAt: ago(1),
      agent, sessionId: null, plan: null, folder: 'work-story-live', activities: [prompt],
      runs: [{ id: RUN, state: 'running', startedAt: ago(60), agent, model }],
    } satisfies AgentSession, ...s.agentSessions],
  }))
  return '/workbench/' + ID
}

export const SessionLiveHosted: Story = {
  ...page('/workbench', { setup: hostedRun }),
  name: 'Session live hosted',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() => expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent('Working…'))
    const asked = (await canvas.findByText(prompt.body)).closest('.ses-prompt')!

    server!.push({ type: 'started' }, { type: 'text', text: 'Reading the brief.' })
    const thought = (await canvas.findByText('Reading the brief.')).closest('.ses-thought')!

    await expectNoReplay(thought, async () => {
      server!.push({ type: 'step', id: 's1', tool: 'Read', label: 'Read budget.xlsx', detail: '' })
      await canvas.findByText('Read budget.xlsx')
    })

    await expectNoReplay(thought, async () => {
      server!.stored()
      await waitFor(() => expect(canvas.getByText('Read budget.xlsx')).toBeInTheDocument())
    })

    await expectNoReplay(thought, async () => {
      server!.push({ type: 'stepDone', id: 's1', ok: true }, { type: 'text', text: 'The total is 42.' })
      await canvas.findByText('The total is 42.')
    })

    await expectNoReplay(asked, async () => {
      server!.push({ type: 'done', text: 'The total is 42.' })
      server!.stored('done')
      await waitFor(() => expect(canvasElement.querySelector('.ses-response')).toHaveTextContent('The total is 42.'))
    })
    await waitFor(() => expect(canvasElement.querySelector('.ses-thread .ses-status')).toBeNull())
  },
}

const showPage = (state: DocumentVisibilityState) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}

export const SessionSeenWhenVisible: Story = {
  ...page('/workbench', { setup: hostedRun }),
  name: 'Session answer is seen on a visible page only, and when a hidden page comes back',
  play: async ({ canvasElement }) => {
    const session = () => getState().agentSessions.find(x => x.id === ID)!
    const lastAt = () => session().activities.at(-1)!.at
    await waitFor(() => expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent('Working…'))
    server!.push({ type: 'started' }, { type: 'text', text: 'Reading the brief.', at: ago(-60) })
    server!.stored()
    await waitFor(() => expect(session().seenAt).toBe(lastAt()))
    const before = session().seenAt
    showPage('hidden')
    try {
      server!.push({ type: 'done', text: 'The total is 42.', at: ago(-120) })
      server!.stored('done')
      await waitFor(() => expect(canvasElement.querySelector('.ses-response')).toHaveTextContent('The total is 42.'))
      await new Promise(resolve => setTimeout(resolve, 100))
      await expect(session().seenAt).toBe(before)
      showPage('visible')
      await expect(session().seenAt).toBe(lastAt())
      await expect(lastAt() > before!).toBe(true)
    } finally {
      delete (document as { visibilityState?: unknown }).visibilityState
    }
  },
}

export const SessionEndingHosted: Story = {
  ...page('/workbench', { setup: hostedRun }),
  name: 'Session ending hosted',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() => expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent('Working…'))
    server!.push({ type: 'started' }, { type: 'step', id: 's1', tool: 'Read', label: 'Read budget.xlsx', detail: '' }, { type: 'stepDone', id: 's1', ok: true }, { type: 'text', id: 'text-1', text: 'The total is 42.' })
    await canvas.findByText('The total is 42.')

    const shown = canvasElement.querySelector('.ses-thread')!
    const missing: string[] = []
    const watch = new MutationObserver(() => { if (!shown.textContent.includes('The total is 42.')) missing.push(shown.textContent) })
    watch.observe(shown, { childList: true, subtree: true, characterData: true })

    server!.push({ type: 'done', text: 'The total is 42.' })
    server!.record({ state: 'done' })
    await waitFor(() => expect(shown.querySelector('.ses-response')).toHaveTextContent('The total is 42.'))
    await expect(shown.querySelector('.as-tools-fold')).toBeInTheDocument()

    await expectNoReplay(shown.querySelector('.ses-response')!, async () => {
      server!.stored('done')
      await waitFor(() => expect(shown.querySelector('.ses-status')).toBeNull())
    })
    watch.disconnect()
    await expect(missing).toEqual([])
  },
}

export const SessionToolsHosted: Story = {
  ...page('/workbench', { setup: hostedRun }),
  name: 'Session tools hosted',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() => expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent('Working…'))
    server!.push({ type: 'started' }, { type: 'step', id: 's1', tool: 'Read', label: 'Read budget.xlsx', detail: '' }, { type: 'stepDone', id: 's1', ok: true })
    await canvas.findByRole('button', { name: 'Read 1 file' })
    server!.push({ type: 'step', id: 's2', tool: 'Bash', label: 'Add up the rows', detail: '' }, { type: 'stepDone', id: 's2', ok: true })
    await canvas.findByRole('button', { name: 'Read 1 file, took 1 step' })
  },
}

const ENDINGS: [state: RunState, last: Partial<SessionActivity>, said: string, interrupted?: true][] = [
  ['done', { type: 'response', body: 'The total is 42.' }, 'Legan finished.'],
  ['waiting_input', { type: 'elicitation', body: 'Which budget should I use?' }, 'Legan needs your input.'],
  ['stopped', { type: 'response', signal: 'stop', body: 'You stopped Legan.' }, 'You stopped Legan.'],
  ['stopped', { type: 'response', signal: 'stop', body: 'Stopped before finishing.' }, 'Legan stopped before finishing.', true],
  ['failed', { type: 'error', body: 'The agent exited.' }, 'Legan couldn’t finish.'],
  ['lost', { type: 'error', title: 'Lost contact with “Studio laptop”', body: 'It may have done part of the work.' }, 'Lost contact with “Studio laptop”.'],
]

export const SessionEndingsAnnounced: Story = {
  ...page('/workbench', { setup: hostedRun }),
  name: 'Session endings are each announced once',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const status = await waitFor(() => canvasElement.querySelector<HTMLElement>('.ses-thread > [role="status"]')!)
    const said: string[] = []
    const listen = new MutationObserver(() => { if (status.textContent) said.push(status.textContent) })
    listen.observe(status, { childList: true, subtree: true, characterData: true })
    const set = (run: Partial<AgentSession['runs'][number]>, last: SessionActivity[] = []) => update(s => ({
      agentSessions: s.agentSessions.map(x => (x.id === ID ? { ...x, activities: [prompt, ...last], runs: [{ id: RUN, startedAt: ago(60), agent: 'claude' as const, state: 'running' as const, ...run }] } : x)),
    }))

    server!.push({ type: 'started' })
    for (const word of ['The ', 'total ', 'is ', '42.']) {
      server!.push({ type: 'textDelta', id: 'text-1', text: word })
      await waitFor(() => expect(canvasElement.querySelector('.ses-thought')).toHaveTextContent(word.trim()))
    }
    await expect(said).toEqual([])

    for (const [state, last, words, interrupted] of ENDINGS) {
      set({ state, endedAt: ago(0), ...(interrupted && { interrupted }) }, [{ id: RUN + '-end', runId: RUN, at: ago(0), type: 'response', ...last }])
      await waitFor(() => expect(status).toHaveTextContent(words))
      set({})
      await waitFor(() => expect(status).toBeEmptyDOMElement())
      await canvas.findByText('Working…', { selector: '.ses-status *' })
    }
    listen.disconnect()
    await expect(said).toEqual(ENDINGS.map(([, , words]) => words))
    await expect(canvasElement.querySelector('.ses-thread > [role="status"]')).toBe(status)
  },
}

const drawnWith = (el: Element) => Reflect.get(el, Object.keys(el).find(key => key.startsWith('__reactProps$'))!) as unknown

export const SessionCountingHosted: Story = {
  ...page('/workbench', { setup: hostedRun }),
  name: 'Session counting hosted',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() => expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent('Working…'))
    server!.push({ type: 'started' }, { type: 'text', id: 'text-1', text: 'Reading the brief.' })
    const sidebar = canvasElement.querySelector('.as-work-side .as-sessions')!
    const screen = canvasElement.querySelector('.as-sess-scroll')!
    const thought = (await canvas.findByText('Reading the brief.')).closest('.ses-thought')!
    const parts = [sidebar, screen, thought]
    const before = parts.map(drawnWith)

    server!.push({ type: 'textDelta', id: 'text-2', text: 'Now the numbers.' })
    await canvas.findByText('Now the numbers.')
    await expect(parts.map((el, i) => drawnWith(el) === before[i])).toEqual([true, true, true])

    server!.record({ unconfirmed: true })
    await waitFor(() => expect(drawnWith(sidebar)).not.toBe(before[0]))
    const unconfirmed = parts.map(drawnWith)
    server!.push({ type: 'textDelta', id: 'text-2', text: ' And the total.' })
    await canvas.findByText('Now the numbers. And the total.')
    await expect(parts.map((el, i) => drawnWith(el) === unconfirmed[i])).toEqual([true, true, true])
    server!.record({ unconfirmed: undefined })
    await waitFor(() => expect(drawnWith(sidebar)).not.toBe(unconfirmed[0]))
    before.splice(0, before.length, ...parts.map(drawnWith))

    server!.record({ requestedModel: 'opus' })
    await waitFor(() => expect(drawnWith(screen)).not.toBe(before[1]))
    await expect(drawnWith(sidebar)).toBe(before[0])
    server!.record({ machine: 'another-computer' })
    await waitFor(() => expect(drawnWith(sidebar)).not.toBe(before[0]))
  },
}

const BRIEF = ['# Office lease brief', '', 'The lease runs three years from March.', '', '## Costs', '', '- Rent: 42 million a month', '- Deposit: three months', '- Service fee: included', '', '## Risks', '', '| Building | Desks |', '| --- | --- |', '| Han River | 40 |', '', 'Prices come from the [market report](https://example.com/market).', '', 'The landlord may raise the rent after the first year.']

export const SessionWritingHosted: Story = {
  ...page('/workbench', { setup: hostedRun }),
  name: 'Session writing hosted',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() => expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent('Working…'))
    server!.push({ type: 'started' }, { type: 'textDelta', id: 'text-1', text: 'I read the lease and I am ' })
    await waitFor(() => expect(canvasElement.querySelector('.ses-thought')).toHaveTextContent('I read the lease and I am'))
    const thought = canvasElement.querySelector('.ses-thought')!
    await expectNoReplay(thought, async () => {
      server!.push({ type: 'textDelta', id: 'text-1', text: 'writing the brief now.' })
      await waitFor(() => expect(thought).toHaveTextContent('I read the lease and I am writing the brief now.'))
    })

    server!.push({ type: 'step', id: 'w1', tool: 'Write', label: 'Writing brief.md', detail: '' }, { type: 'writeDelta', id: 'w1', text: BRIEF.slice(0, 3).join('\n') })
    const status = canvasElement.querySelector<HTMLElement>('.ses-thread .ses-status')!
    await waitFor(() => expect(status).toHaveTextContent('Writing brief.md'))
    await waitFor(() => expect(status).toHaveTextContent('3 lines'))
    const box = await waitFor(() => canvasElement.querySelector<HTMLElement>('.ses-writing')!)
    await waitFor(() => expect(box).toHaveTextContent('The lease runs three years from March.'))
    const height = box.getBoundingClientRect().height

    server!.push({ type: 'writeDelta', id: 'w1', text: '\n' + BRIEF.slice(3).join('\n') })
    await waitFor(() => expect(status).toHaveTextContent('19 lines'))
    await waitFor(() => expect(box).toHaveTextContent('The landlord may raise the rent after the first year.'))
    await expect(status.querySelector('[role="status"]')).toHaveTextContent(/^Writing brief\.md$/)
    for (const stop of box.querySelectorAll<HTMLElement>('[tabindex], a[href]')) {
      stop.focus()
      await expect(stop).not.toHaveFocus()
    }
    await expect(box.querySelectorAll('[tabindex], a[href]')).toHaveLength(2)
    await expect(box.getBoundingClientRect().height).toBe(height)
    await expect(canvas.getByRole('heading', { name: 'Office lease brief', hidden: true })).toBeInTheDocument()

    server!.push({ type: 'stepDone', id: 'w1', ok: true, label: 'Wrote brief.md', detail: '19 lines' })
    await waitFor(() => expect(canvasElement.querySelector('.ses-thread > [role="status"]')).toHaveTextContent(/^Wrote brief\.md$/))
    await expect(canvasElement.querySelector('.ses-writing')).toBeNull()
  },
}

function writingRun() {
  const path = hostedRun()
  server!.push(
    { type: 'started' },
    { type: 'textDelta', id: 'text-1', text: 'I read the lease and I am writing the brief now.' },
    { type: 'step', id: 'w1', tool: 'Write', label: 'Writing brief.md', detail: '' },
    { type: 'writeDelta', id: 'w1', text: BRIEF.join('\n') },
  )
  server!.stored()
  return path
}

export const SessionWritingStill: Story = {
  ...page('/workbench', { setup: writingRun }),
  name: 'Session writing still',
  play: async ({ canvasElement }) => {
    const box = await waitFor(() => canvasElement.querySelector<HTMLElement>('.ses-writing')!)
    await expect(box).toHaveTextContent('The landlord may raise the rent after the first year.')
    await expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent('19 lines')
  },
}

const cardIn = (canvasElement: HTMLElement, state: string) => waitFor(() => {
  const card = canvasElement.querySelector<HTMLElement>('.ses-doc.' + state)
  expect(card).not.toBeNull()
  return card!
})

const run = (changes: object) => update(s => ({ agentSessions: s.agentSessions.map(x => x.id === ID ? { ...x, runs: x.runs.map(r => ({ ...r, ...changes })) } : x) }))

function savedResult(doc: Pick<Doc, 'title' | 'body'>) {
  const id = 'story-live-result'
  update(s => ({
    documents: [{ ...s.documents[0]!, id, kind: 'document', ...doc } as unknown as Doc, ...s.documents],
    documentVersions: [{ id: `ver_${id}_1`, document: id, n: 1, kind: 'document', reason: 'agent', by: 'legan', run: RUN, restoredFrom: null, rev: 1, applied: true, kept: true, title: doc.title, bytes: 400, at: ago(0) } satisfies DocumentVersion],
    agentSessions: s.agentSessions.map(x => x.id === ID ? { ...x, document: id, documents: [id] } : x),
  }))
  run({ saving: false })
}

export const SessionResultGrows: Story = {
  ...page('/workbench', { setup: () => { localStorage.removeItem('legan.split.work-session'); return hostedRun() } }),
  name: 'Session document grows into its result card',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() => expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent('Working…'))
    await userEvent.click(await canvas.findByRole('button', { name: 'Chat details' }))
    await userEvent.click(within(await canvas.findByRole('complementary', { name: 'Chat details' })).getByRole('button', { name: 'Close pane' }))
    await waitFor(() => expect(canvasElement.querySelector('.split-pane')).toBeNull())
    server!.push({ type: 'started' }, { type: 'step', id: 'w1', tool: 'Write', label: 'Writing report.md', detail: '' }, { type: 'writeDelta', id: 'w1', text: BRIEF.slice(0, 4).join('\n') })
    const card = await cardIn(canvasElement, 'is-writing')
    await waitFor(() => expect(card).toHaveTextContent(/Office lease brief.*Document.*10 words/))
    await expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent(/^Writing the document$/)
    const height = card.getBoundingClientRect().height

    server!.push({ type: 'writeDelta', id: 'w1', text: '\n' + BRIEF.slice(4).join('\n') })
    await waitFor(() => expect(card).toHaveTextContent('The landlord may raise the rent after the first year.'))
    server!.push({ type: 'stepDone', id: 'w1', ok: true, label: 'Wrote report.md', detail: '19 lines' })
    await waitFor(() => expect(card).toHaveTextContent(/Document.*Draft/))
    await waitFor(() => expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent('Working…'))
    await expect(card.isConnected).toBe(true)
    await waitFor(() => expect(card).toHaveTextContent('The landlord may raise the rent after the first year.'))

    server!.stored('done')
    run({ saving: true })
    const saving = await cardIn(canvasElement, 'is-saving')
    await expect(saving).toHaveTextContent(/Office lease brief.*Saving the result…/)
    await expect(saving).toHaveTextContent('The landlord may raise the rent after the first year.')
    await expect(saving.getBoundingClientRect().height).toBe(height)

    savedResult({ title: 'Office lease brief', body: [{ id: 'b1', type: 'p', text: 'The lease runs three years from March.' }] as Doc['body'] })
    const result = await canvas.findByRole('article', { name: /^Office lease brief.*Created.*Version 1/ })
    await expect(result).toHaveTextContent('The lease runs three years from March.')
    await expect(result.getBoundingClientRect().height).toBe(height)
    await expect(canvas.getByRole('button', { name: 'Documents and details' }), 'a pane the person closed stays closed').toHaveAttribute('aria-expanded', 'false')
    await expect(canvasElement.querySelectorAll('.ses-doc')).toHaveLength(1)
    await expect(canvasElement.querySelector('.ses-thread')).not.toHaveTextContent('report.md')
  },
}

export const SessionWritesPointsToCheck: Story = {
  ...page('/workbench', { setup: hostedRun }),
  name: 'Session writes the points to check, by name only',
  play: async ({ canvasElement }) => {
    const status = await waitFor(() => canvasElement.querySelector<HTMLElement>('.ses-thread .ses-status')!)
    server!.push({ type: 'started' },
      { type: 'step', id: 'r1', tool: 'Read', label: 'Read budget.xlsx', detail: '' }, { type: 'stepDone', id: 'r1', ok: false },
      { type: 'step', id: 'w1', tool: 'Write', label: 'Writing checks.json', detail: '' },
      { type: 'writeDelta', id: 'w1', text: '{ "checks": [\n  { "says": "The rent is 60% of the cost",\n' })
    await waitFor(() => expect(status).toHaveTextContent(/^Writing the points to check$/))
    await expect(canvasElement.querySelector('.ses-writing')).toBeNull()
    await expect(canvasElement.querySelector('.ses-thread')).not.toHaveTextContent(/says|\{|failed/)
    await expect(canvasElement.querySelector('.as-tools-fold')).toHaveTextContent('Read 1 file')
  },
}

export const SessionDeckGrows: Story = {
  ...page('/workbench', { setup: hostedRun }),
  name: 'Session deck lists its slides while it is written',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent('Working…'))
    server!.push({ type: 'started' }, { type: 'step', id: 'w1', tool: 'Write', label: 'Writing deck.json', detail: '' },
      { type: 'writeDelta', id: 'w1', text: '{ "slides": [ { "layout": "title", "title": "Office lease review" }, { "layout": "chart", "title": "Rent is 60% of the cost" }, { "layout": "act' })
    const card = await cardIn(canvasElement, 'is-writing')
    await waitFor(() => expect([...card.querySelectorAll('.ses-doc-outline > li')].map(li => li.textContent)).toEqual(['Office lease review', 'Rent is 60% of the cost']))
    await expect(card).toHaveTextContent(/Deck.*2 slides/)
    await expect(card).not.toHaveTextContent(/layout|\{/)
    await expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent(/^Writing the deck$/)
  },
}

export const SessionLiveGrokBuild: Story = {
  ...page('/workbench', { setup: () => hostedRun('grok', 'model-one') }),
  name: 'A run by Grok Build shows its steps, its answer and its name',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() => expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent('Working…'))
    server!.push({ type: 'started' }, { type: 'text', text: 'Reading the brief.' }, { type: 'step', id: 's1', tool: 'Read', label: 'Read budget.xlsx', detail: '' })
    await waitFor(() => expect(canvas.getByText('Reading the brief.')).toBeVisible())
    await waitFor(() => expect(canvas.getByText('Read budget.xlsx')).toBeVisible())
    server!.push({ type: 'stepDone', id: 's1', ok: true }, { type: 'text', text: 'The total is 42.' }, { type: 'done', text: 'The total is 42.' })
    server!.stored('done')
    await waitFor(() => expect(canvasElement.querySelector('.ses-response')).toHaveTextContent('The total is 42.'))
    await userEvent.click(canvas.getByRole('button', { name: 'Chat details' }))
    await waitFor(() => expect(canvasElement.querySelector('.as-ses-side')).toHaveTextContent('Grok Build'))
    await expect(canvasElement.querySelector('.as-ses-side')).not.toHaveTextContent(/Claude Code|Codex/)
  },
}
