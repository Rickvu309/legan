import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor, within } from 'storybook/test'
import type { AgentRun, AgentSession, Doc, PaintedDeck, SessionActivity } from '../../../../shared/index.ts'
import { update } from '../../lib/store.ts'
import { scriptLive } from '../../lib/remote/testing/liveScript.ts'
import { page, pageParameters } from '../StoryPage.tsx'
import { addPaintedDeck, paintedDoc, paintedSample, paintedVersion, serve } from '../../lib/remote/testing/paintedDeck.ts'

export default {
  title: 'Pages/Deck result card',
  id: 'pages-deck-result-card',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()
let asked: string[] = []
const TOOL = 'mcp__legan__airdesign_execute'

function deckRun(name: string, state: 'running' | 'done', answers: (id: string, run: string) => Parameters<typeof serve>[0], drawn?: Doc) {
  const session = 'story-' + name, run = 'run-' + name, id = 'deck-' + run
  const step = (n: number): SessionActivity => ({ id: `${run}:s${n}`, runId: run, at: ago(60 - n), type: 'action', action: { tool: TOOL, label: 'Worked on the slides', detail: '', state: 'done' } })
  const change = (fn: (session: AgentSession) => AgentSession) => update(s => ({ agentSessions: s.agentSessions.map(x => (x.id === session ? fn(x) : x)) }))
  const prompt: SessionActivity = { id: run + '-ask', runId: run, at: ago(60), type: 'prompt', body: 'Make a short board deck from the Q3 files.' }
  const end: SessionActivity = { id: run + '-end', runId: run, at: ago(0), type: 'response', body: 'The deck is ready.' }
  const save = () => {
    addPaintedDeck(id, [paintedVersion(id, 1, { run })])
    if (drawn) update(s => ({ documents: s.documents.map(d => (d.id === id ? { ...drawn, id } : d)) }))
    change(x => ({ ...x, document: id, documents: [id], runs: x.runs.map(r => { const { saving: _, ...rest } = r as typeof r & { saving?: boolean }; return rest }) }))
  }
  return {
    id,
    steps: (count: number) => change(x => ({ ...x, activities: [prompt, ...Array.from({ length: count }, (_, i) => step(i + 1))] })),
    finish: () => {
      update(s => ({ agentRuns: s.agentRuns!.map(r => (r.id === run ? { ...r, state: 'done' } : r)) }))
      change(x => ({ ...x, runs: x.runs.map(r => ({ ...r, state: 'done', saving: true, endedAt: ago(0) })), activities: [...x.activities, end] }))
    },
    save,
    story: page('/workbench/' + session, {
      setup: () => {
        scriptLive({ api: { runs: { events: async () => ({ events: [], lastSeq: 0 }) } } })
        update(s => ({
          remote: { status: 'live' },
          agentRuns: [{ id: run, session, state, agent: 'claude', events: 0 } as AgentRun],
          agentSessions: [{
            id: session, issue: null, document: null, project: null, title: 'Q3 board deck', creator: s.session.me, createdAt: ago(60), seenAt: ago(1),
            agent: 'claude', sessionId: null, plan: null, folder: 'work-' + name, activities: state === 'done' ? [prompt, step(1), end] : [prompt],
            runs: [{ id: run, state, startedAt: ago(60), agent: 'claude', model: 'sonnet', ...(state === 'done' && { endedAt: ago(1) }) }],
          } satisfies AgentSession, ...s.agentSessions],
        }))
        if (state === 'done') save()
      },
      beforeEach: () => {
        localStorage.removeItem('legan.split.work-session')
        const server = serve(answers(id, run))
        asked = server.asked
        return server.restore
      },
    }),
  }
}

const cardOf = (canvasElement: HTMLElement) => waitFor(() => {
  const card = canvasElement.querySelector<HTMLElement>('.ses-doc.is-card')
  expect(card).not.toBeNull()
  return card!
})
const slidesIn = (card: HTMLElement) => [...card.querySelectorAll<HTMLElement>('.ps')]
const textIn = (slide: HTMLElement) => slide.shadowRoot!.querySelector('.page')!.textContent

const saved = deckRun('deck-card', 'done', id => ({ [`/documents/${id}/slides`]: () => ({ body: paintedSample }) }))

export const Finished: Story = {
  ...saved.story,
  name: 'Deck card shows its real slides',
  play: async ({ canvasElement }) => {
    const card = within(await cardOf(canvasElement))
    const row = await card.findByRole('img', { name: new RegExp('^4 slides: ' + paintedSample.slides[0]!.title) })
    const slides = slidesIn(row)
    await expect(slides).toHaveLength(4)
    await expect(textIn(slides[1]!)).toContain('$13.4M')
    const seen = slides.map(slide => slide.getBoundingClientRect()).filter(box => box.width > 0)
    await expect(seen.length).toBeGreaterThanOrEqual(2)
    for (const box of seen) {
      await expect(Math.abs(box.width / box.height - 16 / 9)).toBeLessThan(0.02)
    }
    await expect(card.getByRole('button', { name: /^Open / })).toBeVisible()
    await expect(asked).toEqual([`GET /documents/${saved.id}/slides`])
  },
}

let count = 0
const built = (slides: number, total?: number): PaintedDeck => ({ ...paintedSample, rev: slides, slides: total ? paintedSample.slides.slice(0, total).map((slide, i) => ({ ...slide, ready: i < slides })) : paintedSample.slides.slice(0, slides) })
const growing = deckRun('deck-card-grows', 'running', (id, run) => ({
  [`/decks/runs/${run}`]: () => (count ? { body: built(count, 4) } : { status: 404 }),
  [`/documents/${id}/slides`]: () => ({ body: paintedSample }),
}))

export const Growing: Story = {
  ...growing.story,
  name: 'Deck card fills with slides, then becomes the result at the same height',
  play: async ({ canvasElement }) => {
    count = 0
    await within(canvasElement).findByText('Make a short board deck from the Q3 files.')
    growing.steps(1)
    const card = await cardOf(canvasElement)
    await expect(slidesIn(card)).toHaveLength(0)
    const height = card.getBoundingClientRect().height
    count = 2
    growing.steps(2)
    await waitFor(() => expect(card).toHaveTextContent(/Deck.*2 of 4 slides/))
    await expect(slidesIn(card)).toHaveLength(2)
    count = 4
    growing.steps(3)
    await waitFor(() => expect(slidesIn(card)).toHaveLength(4))
    growing.finish()
    await waitFor(() => expect(canvasElement.querySelector('.ses-doc.is-saving')).toHaveTextContent('Saving the result…'))
    await expect(slidesIn(canvasElement.querySelector('.ses-doc.is-saving')!)).toHaveLength(4)
    growing.save()
    const result = await within(canvasElement).findByRole('article', { name: /Deck.*Created.*Version 1/ })
    await waitFor(() => expect(slidesIn(result)).toHaveLength(4))
    await expect(Math.abs(result.getBoundingClientRect().height - height)).toBeLessThanOrEqual(1)
  },
}

let title = false
const { slides } = paintedSample
const reworded: PaintedDeck = { ...paintedSample, rev: 2, slides: [{ ...slides[0]!, html: slides[0]!.html.replace('board update', 'board review') }, ...slides.slice(1)] }
const editable = (name: string) => deckRun(name, 'done', id => ({ [`/documents/${id}/slides`]: () => ({ body: title ? reworded : paintedSample }) }))
const editByHand = async (id: string, card: HTMLElement) => {
  title = false
  await waitFor(() => expect(slidesIn(card)).toHaveLength(4))
  title = true
  update(s => ({
    documents: s.documents.map(d => (d.id === id ? { ...d, design: { format: 'airdesign-1', fold: { edited: true } } } : d)),
    documentVersions: [paintedVersion(id, 2, { reason: 'saved', by: s.session.me, run: null }), ...s.documentVersions!],
  }))
  await waitFor(() => expect(card).toHaveTextContent(/Deck.*Created.*Version 1.*Edited to version 2/))
}

const edited = editable('deck-card-edited')

export const Edited: Story = {
  ...edited.story,
  name: 'Deck card keeps its slides after a person edits one, and names the version it shows',
  play: async ({ canvasElement }) => {
    const card = await cardOf(canvasElement)
    await waitFor(() => expect(slidesIn(card)).toHaveLength(4))
    const height = card.getBoundingClientRect().height
    await editByHand(edited.id, card)
    await waitFor(() => expect(textIn(slidesIn(card)[0]!)).toContain('board review'))
    await expect(slidesIn(card)).toHaveLength(4)
    await expect(within(card).getByRole('button', { name: /^Export / })).toBeVisible()
    if (card.clientWidth > 560) await expect(Math.abs(card.getBoundingClientRect().height - height)).toBeLessThanOrEqual(1)
  },
}

const replaced = editable('deck-card-replaced')

export const Replaced: Story = {
  ...replaced.story,
  name: 'Deck card gives its slides up when Legan makes a newer version',
  play: async ({ canvasElement }) => {
    const card = await cardOf(canvasElement)
    await editByHand(replaced.id, card)
    update(s => ({ documentVersions: [paintedVersion(replaced.id, 3, { run: 'another-run' }), ...s.documentVersions!] }))
    await waitFor(() => expect(slidesIn(card)).toHaveLength(0))
    await expect(card).not.toHaveTextContent(/Edited to/)
  },
}

let cut = true
const retried = deckRun('deck-card-retried', 'running', (_id, run) => ({
  [`/decks/runs/${run}`]: () => (cut ? { status: 503, body: { error: { code: 'unavailable', message: 'Busy' } } } : { body: built(2, 4) }),
}))

export const Retried: Story = {
  ...retried.story,
  name: 'Deck card and document pane share one retry when the slides fail once',
  play: async ({ canvasElement }) => {
    cut = true
    await within(canvasElement).findByText('Make a short board deck from the Q3 files.')
    retried.steps(1)
    const card = await cardOf(canvasElement)
    const requests = () => asked.filter(request => request.includes('/decks/runs/')).length
    await waitFor(() => expect(requests()).toBe(1))
    cut = false
    await waitFor(() => expect(card).toHaveTextContent(/2 of 4 slides/), { timeout: 8000 })
    const pane = await within(canvasElement).findByRole('complementary', { name: 'Document pane' })
    await waitFor(() => expect(pane).toBeVisible())
    await new Promise(done => setTimeout(done, 500))
    await expect(requests()).toBe(2)
  },
}

let up = false
const failing = deckRun('deck-card-fails', 'done', id => ({ [`/documents/${id}/slides`]: () => (up ? { body: paintedSample } : { status: 503, body: { error: { code: 'unavailable', message: 'Busy' } } }) }))

export const Failed: Story = {
  ...failing.story,
  name: 'Deck card says its slides didn’t load, and tries again',
  play: async ({ canvasElement }) => {
    up = false
    const card = within(await cardOf(canvasElement))
    const again = await card.findByRole('button', { name: 'Try again' })
    await expect(card.getByText(/Couldn’t show the slides/)).toBeVisible()
    up = true
    again.click()
    await expect(await card.findByRole('img', { name: /^4 slides/ })).toBeVisible()
  },
}

const { design: _design, ...plain } = paintedDoc('drawn')
const drawn: Doc = { ...plain, slides: [{ id: 's1', layout: 'title', title: 'Q3 board update', body: 'January 2027', notes: '', source: '' }] }
const old = deckRun('deck-card-old', 'done', () => ({}), drawn)

export const OldDeck: Story = {
  ...old.story,
  name: 'An old deck’s card keeps its drawn first slide and asks the server for nothing',
  play: async ({ canvasElement }) => {
    const card = within(await cardOf(canvasElement))
    await expect(await card.findByRole('img', { name: 'First slide: Q3 board update' })).toBeVisible()
    await expect(card.getByText('1 slide')).toBeVisible()
    await expect(slidesIn(canvasElement)).toHaveLength(0)
    await expect(asked.filter(request => /slides|decks/.test(request))).toEqual([])
  },
}
