import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentRun, AgentSession, SessionActivity } from '../../../../../shared/index.ts'
import { reduced } from '../../../design-system/index.ts'
import { update } from '../../../lib/store.ts'
import { scriptLive } from '../../../lib/remote/testing/liveScript.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { addPaintedDeck, paintedSample, paintedVersion, serve } from '../../../lib/remote/testing/paintedDeck.ts'

export default {
  title: 'Pages/Deck being made',
  id: 'pages-deck-being-made',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()

let ready = 0
let failing = false

const nineSlides = Array.from({ length: 9 }, (_, i) => ({ ...paintedSample.slides[i % paintedSample.slides.length]!, id: `slide-${i + 1}` }))

const deckRun = (name: string, { had = 0, planned = false, held = 0 }: { had?: number; planned?: boolean; held?: number } = {}) => {
  const session = 'story-' + name, run = 'run-' + name, id = had ? 'deck-before-' + name : 'deck-' + run
  const earlier = run + '-earlier'
  const next = run + '-next'
  const step = (n: number): SessionActivity => ({ id: `${run}:s${n}`, runId: run, at: ago(60 - n), type: 'action', action: { tool: 'mcp__legan__airdesign_execute', label: `Made slide ${n}`, detail: '', state: 'done' } })
  const prompt: SessionActivity = { id: run + '-ask', runId: run, at: ago(60), type: 'prompt', body: 'Make a short board deck from the Q3 files.' }
  const change = (fn: (session: AgentSession) => AgentSession) => update(s => ({ agentSessions: s.agentSessions.map(x => (x.id === session ? fn(x) : x)) }))
  const end = (state: 'done' | 'stopped' | 'waiting_input', saving = false) => {
    update(s => ({ agentRuns: s.agentRuns!.map(r => (r.id === run ? { ...r, state } : r)) }))
    const event = { id: run + '-end', runId: run, at: ago(0) }
    const last: SessionActivity = state === 'waiting_input' ? { ...event, type: 'elicitation', body: 'Which budget should I use?' }
      : state === 'stopped' ? { ...event, type: 'response', signal: 'stop', body: 'You stopped this run.' }
        : { ...event, type: 'response', body: saving ? 'The deck is ready.' : 'The deck couldn’t be saved.' }
    change(x => ({
      ...x, runs: x.runs.map(r => ({ ...r, state, endedAt: ago(0), ...(saving && { saving: true as const }) })),
      activities: [...x.activities, last],
    }))
  }
  return {
    show(count: number) {
      ready = count
      change(x => ({ ...x, activities: [prompt, ...Array.from({ length: count }, (_, i) => step(i + 1))] }))
    },
    plan: () => change(x => ({ ...x, activities: [prompt, step(1)] })),
    saving: () => end('done', true),
    ask: () => end('waiting_input'),
    notSaved: () => end('done'),
    finish() {
      if (had) update(s => ({ documentVersions: [paintedVersion(id, 2, { run }), ...s.documentVersions ?? []] }))
      else addPaintedDeck(id, [paintedVersion(id, 1, { run })])
      change(x => ({ ...x, document: id, documents: [id], runs: x.runs.map(r => { const { saving: _, ...rest } = r; return rest }) }))
    },
    another() {
      const action = step(1)
      change(x => ({
        ...x, runs: [...x.runs, { id: next, state: 'running', startedAt: ago(0), agent: 'claude' }],
        activities: [...x.activities, { ...prompt, id: next + '-ask', runId: next, at: ago(0) }, { ...action, id: next + '-step', runId: next, at: ago(0) }],
      }))
    },
    remove: () => update(s => ({ documents: s.documents.filter(d => d.id !== id) })),
    stop: () => end('stopped'),
    fail: (on: boolean) => { failing = on },
    lose: () => {
      update(s => ({ agentRuns: s.agentRuns!.map(r => (r.id === run ? { ...r, state: 'lost' as const } : r)) }))
      change(x => ({ ...x, runs: x.runs.map(r => ({ ...r, state: 'lost' as const })) }))
    },
    story: page('/workbench/' + session, {
      setup: () => {
        ready = held
        failing = false
        if (had) addPaintedDeck(id, [paintedVersion(id, 1, { run: earlier })])
        scriptLive({ api: { runs: { events: async () => ({ events: [], lastSeq: 0 }) } } })
        update(s => ({
          remote: { status: 'live' },
          agentRuns: [{ id: run, session, state: 'running', agent: 'claude', events: 0, ...(had && { document: id }) } as AgentRun],
          agentSessions: [{
            id: session, issue: null, document: had ? id : null, ...(had && { documents: [id] }), project: 'q1-launch', title: 'Q3 board deck', creator: s.session.me, createdAt: ago(60), seenAt: ago(1),
            agent: 'claude', sessionId: null, plan: null, folder: 'work-' + name, activities: [prompt, ...Array.from({ length: held }, (_, i) => step(i + 1))], runs: [...(had ? [{ id: earlier, state: 'done' as const, startedAt: ago(120), endedAt: ago(90), agent: 'claude' as const }] : []), { id: run, state: 'running', startedAt: ago(60), agent: 'claude', model: 'sonnet' }],
          } satisfies AgentSession, ...s.agentSessions],
        }))
      },
      beforeEach: () => {
        localStorage.removeItem('legan.split.work-session')
        const server = serve({
          [`/decks/runs/${next}`]: () => ({ body: { ...paintedSample, slides: paintedSample.slides.slice(0, 1) } }),
          [`/decks/runs/${run}`]: () => (failing ? { status: 503, body: { error: { code: 'unavailable', message: 'Try again.' } } } : ready ? { body: { ...paintedSample, rev: ready, slides: planned ? (held ? nineSlides : paintedSample.slides).map((slide, i) => ({ ...slide, ready: i < ready })) : paintedSample.slides.slice(0, ready) } } : { status: 404 }),
          [`/documents/${id}/slides`]: () => ({ body: had ? { ...paintedSample, slides: paintedSample.slides.slice(0, had) } : paintedSample, wait: new Promise(done => setTimeout(done, 300)) }),
        })
        return server.restore
      },
    }),
  }
}

const paneOf = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('complementary', { name: 'Document pane' }))

const watched = deckRun('deck-made')

const planning = deckRun('deck-planning')

export const Planning: Story = {
  ...planning.story,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('button', { name: 'Chat details' })
    planning.plan()
    await expect(await canvas.findByText('Planning the slides')).toBeVisible()
    planning.show(2)
    await waitFor(() => expect(canvas.queryByText('Planning the slides')).toBeNull())
  },
}

export const Growing: Story = {
  ...watched.story,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('button', { name: 'Chat details' })
    watched.show(1)
    const pane = await paneOf(canvasElement)
    await expect(await pane.findByText('Legan is making this deck. 1 slide so far.')).toBeInTheDocument()
    watched.show(2)
    await waitFor(() => expect(pane.getByText('Slide 2 of 2')).toBeVisible())
    await userEvent.click(pane.getByRole('option', { name: /^Slide 1: / }))
    watched.show(3)
    await waitFor(() => expect(pane.getByText('Slide 1 of 3')).toBeVisible())
    await expect(pane.queryByRole('button', { name: 'Edit anyway' })).toBeNull()
  },
}

const outlined = deckRun('deck-planned', { planned: true })

export const PlannedFirst: Story = {
  ...outlined.story,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('button', { name: 'Chat details' })
    outlined.show(1)
    const pane = await paneOf(canvasElement)
    await expect(await pane.findByText('Legan is making this deck. 1 of 4 slides are ready.')).toBeInTheDocument()
    await waitFor(() => expect(pane.getByText('Slide 1 of 4')).toBeVisible())
    outlined.show(3)
    await waitFor(() => expect(pane.getByText('Slide 3 of 4')).toBeVisible())
    await expect(pane.getByText('Legan is making this deck. 3 of 4 slides are ready.')).toBeInTheDocument()
  },
}

export const PlannedHeld: Story = deckRun('deck-planned-held', { planned: true, held: 3 }).story

const flaky = deckRun('deck-flaky')

export const PreviewRetried: Story = {
  ...flaky.story,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('button', { name: 'Chat details' })
    flaky.fail(true)
    flaky.show(2)
    await new Promise(done => setTimeout(done, 400))
    await expect(within(canvasElement).queryByRole('complementary', { name: 'Document pane' })).toBeNull()
    flaky.fail(false)
    const pane = within(await within(canvasElement).findByRole('complementary', { name: 'Document pane' }, { timeout: 6000 }))
    await waitFor(() => expect(pane.getByText('Slide 2 of 2')).toBeVisible())
    flaky.lose()
    await waitFor(() => expect(pane.getByText(/^Legan lost contact with the computer making this deck/)).toBeVisible())
    await waitFor(() => expect(pane.queryByText(/^Legan is making this deck/)).toBeNull())
  },
}

const finished = deckRun('deck-finished')

export const Finishing: Story = {
  ...finished.story,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('button', { name: 'Chat details' })
    finished.show(4)
    const pane = await paneOf(canvasElement)
    await waitFor(() => expect(pane.getByText('Slide 4 of 4')).toBeVisible())
    const top = canvasElement.querySelector('.dk-canvas')!.getBoundingClientRect().top
    const slide = canvasElement.querySelector('.dk-canvas .ps')!
    const painted = slide.shadowRoot!.firstElementChild
    const gone: string[] = []
    const watch = new MutationObserver(() => { if (!slide.isConnected) gone.push('slide') })
    watch.observe(canvasElement, { childList: true, subtree: true })
    const strip = canvasElement.querySelector<HTMLElement>('.ds-working')!
    const stripTop = strip.getBoundingClientRect().top
    finished.saving()
    await expect(await within(strip).findByText('Saving the deck…')).toBeInTheDocument()
    await expect(strip).toBeVisible()
    await expect(strip.getBoundingClientRect().top).toBe(stripTop)
    await expect(pane.getByLabelText('Legan is working on it')).toBeInTheDocument()
    await expect(slide.shadowRoot!.firstElementChild).toBe(painted)
    await expect(canvasElement.querySelector('.dk-canvas')!.getBoundingClientRect().top).toBe(top)
    finished.finish()
    await expect(await pane.findByRole('button', { name: 'Download' })).toBeVisible()
    await waitFor(() => expect(canvasElement.querySelector('.ds-working')).toBeNull())
    await new Promise(done => setTimeout(done, 500))
    watch.disconnect()
    await expect(gone, 'the slide stays on screen').toEqual([])
    await expect(slide.shadowRoot!.firstElementChild, 'the slide is not drawn again').toBe(painted)
    await expect(pane.getByText('Slide 4 of 4')).toBeVisible()
    await expect(canvasElement.querySelector('.dk-canvas')!.getBoundingClientRect().top, 'the slide does not move').toBe(top)
  },
}

const madeFromStart = async (deck: ReturnType<typeof deckRun>, canvasElement: HTMLElement) => {
  await within(canvasElement).findByRole('button', { name: 'Chat details' })
  deck.show(4)
  const pane = await paneOf(canvasElement)
  await waitFor(() => expect(pane.getByText('Slide 4 of 4')).toBeVisible())
  deck.saving()
  deck.finish()
  await expect(await pane.findByRole('button', { name: 'Download' })).toBeVisible()
  await waitFor(() => expect(canvasElement.querySelector('.ds-working')).toBeNull())
  await expect(pane.getByText('Slide 4 of 4')).toBeVisible()
  return pane
}

const presentsFrom = async (pane: Awaited<ReturnType<typeof paneOf>>, count: string) => {
  await userEvent.click(pane.getByRole('button', { name: 'Present' }))
  const show = await screen.findByRole('dialog', { name: 'Presenting' })
  await expect(show.querySelector('.dk-present-count')).toHaveTextContent(count)
}

const presented = deckRun('deck-presented', { planned: true })

export const PresentedOnceMade: Story = {
  ...presented.story,
  name: 'Present shows a deck from its first slide once Legan has made it',
  play: async ({ canvasElement }) => {
    await presentsFrom(await madeFromStart(presented, canvasElement), '1 / 4')
  },
}

const chosen = deckRun('deck-chosen', { planned: true })

export const PresentedFromChosenSlide: Story = {
  ...chosen.story,
  name: 'Present starts at the slide a person chose, also at the last one',
  play: async ({ canvasElement }) => {
    const pane = await madeFromStart(chosen, canvasElement)
    for (const n of [3, 4]) {
      await userEvent.click(pane.getByRole('option', { name: new RegExp(`^Slide ${n}: `) }))
      await waitFor(() => expect(pane.getByText(`Slide ${n} of 4`)).toBeVisible())
      await presentsFrom(pane, `${n} / 4`)
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Presenting' })).toBeNull())
    }
  },
}

const deleted = deckRun('deck-deleted')

export const Deleted: Story = {
  ...deleted.story,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('button', { name: 'Chat details' })
    deleted.show(2)
    const pane = await paneOf(canvasElement)
    await pane.findByText('Slide 2 of 2')
    deleted.saving()
    await pane.findByText('Saving the deck…')
    deleted.finish()
    await pane.findByRole('button', { name: 'Download' })
    const reply = canvas.getByRole('textbox', { name: 'Reply' })
    await userEvent.type(reply, 'Keep this')
    deleted.remove()
    await waitFor(() => expect(canvas.queryByRole('complementary', { name: 'Document pane' })).toBeNull())
    await expect(canvas.getByRole('button', { name: 'Chat details' })).toHaveAttribute('aria-expanded', 'false')
    await expect(canvas.queryByText('These slides weren’t saved. Check the chat.')).toBeNull()
    await new Promise(requestAnimationFrame)
    await expect(reply).toHaveFocus()
    await expect(reply).toHaveValue('Keep this')
    deleted.another()
    const second = await paneOf(canvasElement)
    await waitFor(() => expect(second.getByText('Slide 1 of 1')).toBeVisible())
  },
}

const paused = (name: string, action: 'ask' | 'notSaved', note: string): Story => {
  const deck = deckRun(name)
  return {
    ...deck.story,
    play: async ({ canvasElement }) => {
      await within(canvasElement).findByRole('button', { name: 'Chat details' })
      deck.show(2)
      const pane = await paneOf(canvasElement)
      await pane.findByText('Slide 2 of 2')
      const strip = canvasElement.querySelector<HTMLElement>('.ds-working')!
      const line = strip.querySelector('.ds-working-long')!.textContent
      await expect(line).toBe('Legan is making this deck. 2 slides so far.')
      const leaving: (string | null | undefined)[] = []
      const watch = new MutationObserver(() => {
        if (strip.isConnected && strip.hasAttribute('data-leaving')) leaving.push(strip.querySelector('.ds-working-long')?.textContent)
      })
      watch.observe(strip, { attributes: true, subtree: true, characterData: true, childList: true })
      try {
        deck[action]()
        await waitFor(() => expect(pane.getByText(note)).toBeVisible())
        await waitFor(() => expect(canvasElement.querySelector('.ds-working')).toBeNull())
      } finally {
        watch.disconnect()
      }
      await expect(leaving.length > 0).toBe(!reduced())
      await expect(leaving.every(text => text === line)).toBe(true)
      await expect(pane.queryByLabelText('Legan is working on it')).toBeNull()
      await expect(pane.getByText('Slide 2 of 2')).toBeVisible()
    },
  }
}

export const Question = paused('deck-question', 'ask', 'Legan needs your input in the chat.')
export const NotSaved = paused('deck-not-saved', 'notSaved', 'These slides weren’t saved. Check the chat.')

const cut = deckRun('deck-stopped')

export const Stopped: Story = {
  ...cut.story,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('button', { name: 'Chat details' })
    cut.show(2)
    const pane = await paneOf(canvasElement)
    await pane.findByText('Slide 2 of 2')
    cut.stop()
    await waitFor(() => expect(pane.getByText('You stopped this deck. These slides aren’t saved.')).toBeVisible())
    await expect(pane.getByText('Slide 2 of 2')).toBeVisible()
  },
}

const changing = deckRun('deck-changed', { had: 3 })

export const Changing: Story = {
  ...changing.story,
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Documents and details' }))
    const pane = await paneOf(canvasElement)
    await waitFor(() => expect(pane.getByText('Slide 1 of 3')).toBeVisible())
    changing.show(4)
    await waitFor(() => expect(pane.getByText('Slide 1 of 4')).toBeVisible())
    await expect(pane.getByTitle('Legan is changing this deck. Slides update as it works.')).toBeInTheDocument()
    changing.saving()
    await waitFor(() => expect(canvasElement.querySelector('.ses-doc.is-saving')).toBeInTheDocument())
    await waitFor(() => expect(pane.getByText('Slide 1 of 3')).toBeVisible())
    await expect(canvasElement.querySelectorAll('.ses-doc.is-saving .ps')).toHaveLength(4)
    changing.finish()
    await waitFor(() => expect(canvasElement.querySelector('.ses-doc.is-saving')).toBeNull())
    await expect(pane.getByRole('button', { name: 'Ask Legan about slide 1' })).toBeVisible()
    changing.remove()
    await waitFor(() => expect(within(canvasElement).getByRole('button', { name: 'Chat details' })).toHaveAttribute('aria-expanded', 'false'))
    await expect(within(canvasElement).queryByText('These slides weren’t saved. Check the chat.')).toBeNull()
  },
}
