import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor, within } from 'storybook/test'
import type { Block, Doc } from '../../../../shared/index.ts'
import { paintedDoc, paintedSample, paintedVersion, serve } from '../../lib/remote/testing/paintedDeck.ts'
import { reset, update } from '../../lib/store.ts'
import { pageParameters } from '../StoryPage.tsx'
import { ResultCard } from './ResultCard.tsx'
import type { ResultItem } from './resultCard.ts'

export default {
  title: 'Pages/Result card',
  id: 'pages-result-card',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Case = { name: string; kind: 'deck' | 'document'; content: Partial<Doc>; edit: Partial<Doc>; n?: number; item?: Partial<ResultItem>; line: string[]; edited: string[]; shows: string; file?: 'Export' | 'Download' | null; headings?: [string, string] }

const id = 'board-update'
const title = 'Board update'
const reply = 'The update is ready for review.'
const NARROW = 280
const WIDE = 760
const { design, kind: _kind, ...base } = paintedDoc(id)
const body = (...texts: string[]): Block[] => texts.map((text, i) => ({ id: `p${i}`, type: 'p', text }))
const slides = (first: string): Doc['slides'] => [{ id: 's1', layout: 'title', title: first, body: 'January 2027', notes: '', source: '' }]

function result({ name, kind, content, edit, n = 1, item, line, edited, shows, file = 'Export', headings }: Case): StoryObj {
  const doc: Doc = { ...base, title, ...(kind === 'deck' && { kind }), ...content }
  const made = [paintedVersion(id, n, { kind }), ...(n > 1 ? [paintedVersion(id, n - 1, { kind })] : [])]
  return {
    name,
    beforeEach: () => {
      reset()
      update({ documents: [doc], documentVersions: made })
      const server = serve({ [`/documents/${id}/slides`]: () => ({ body: paintedSample }) })
      return () => { server.restore(); reset() }
    },
    render: () => (
      <div data-frame style={{ width: 'min(100%, 500px)', marginInline: 'auto' }}>
        <ResultCard item={{ id, title, kind, n, applied: true, created: n === 1, ...item }} open onOpen={() => {}} again={() => {}} />
        <p>{reply}</p>
      </div>
    ),
    play: async ({ canvasElement }) => {
      const canvas = within(canvasElement)
      const card = canvas.getByRole('article')
      const frame = canvasElement.querySelector<HTMLElement>('[data-frame]')!
      const said = () => [...card.querySelector('.ses-doc-line')!.children].map(part => part.textContent)
      const places = () => {
        const kept = frame.style.width
        try {
          return Array.from({ length: WIDE - NARROW + 1 }, (_, i) => {
            frame.style.width = `${NARROW + i}px`
            return canvas.getByText(reply).getBoundingClientRect().top - card.getBoundingClientRect().top
          })
        } finally {
          frame.style.width = kept
        }
      }
      await document.fonts.ready
      await waitFor(() => expect(said()).toEqual(line))
      if (headings) await expect(canvas.getByRole('heading', { name: headings[0] })).toBeVisible()
      const before = places()
      update(s => ({
        documents: [{ ...doc, ...edit }],
        documentVersions: [paintedVersion(id, n + 1, { kind, reason: 'saved', by: s.session.me, run: null }), ...s.documentVersions!],
      }))
      await waitFor(() => expect(said()).toEqual(edited))
      if (doc.design) await expect(await canvas.findByRole('img', { name: /^4 slides/ })).toBeVisible()
      else await expect(canvas.getByText(shows)).toBeVisible()
      await expect(canvas.queryAllByRole('button', { name: /^(Export|Download) / }).map(button => button.getAttribute('aria-label'))).toEqual(file ? [`${file} ${title}`] : [])
      if (headings) await expect(canvas.getByRole('heading', { name: headings[1] })).toBeVisible()
      const after = places()
      await expect(after.flatMap((place, i) => (place > before[i]! ? [`${NARROW + i}: ${before[i]} to ${place}`] : []))).toEqual([])
    },
  }
}

export const Deck = result({
  name: 'A designed deck keeps its slides and Export, and grows no taller, after a person edits it',
  kind: 'deck', content: { design: design! }, edit: { design: { format: 'airdesign-1', fold: { edited: true } } },
  line: ['Deck', 'Created', 'Version 1'], edited: ['Deck', 'Edited to version 2'], shows: '',
})

export const Text = result({
  name: 'A document keeps its preview and Export, and grows no taller, after a person edits it',
  kind: 'document', content: { body: body('First quarter results') }, edit: { body: body('Second quarter results') },
  line: ['Document', 'Created', 'Version 1'], edited: ['Document', 'Edited to version 2'], shows: 'Second quarter results',
})

export const Slides = result({
  name: 'A deck of plain slides keeps its first slide, and grows no taller, after a person edits it',
  kind: 'deck', content: { slides: slides('First quarter') }, edit: { slides: slides('Second quarter') },
  line: ['Deck', 'Created', 'Version 1'], edited: ['Deck', 'Edited to version 2'], shows: 'Second quarter', file: null,
})

const revisions: NonNullable<Doc['revisions']> = [
  { n: 11, who: 'legan', date: 'Dec 16', body: body('Revenue rose', 'Costs fell') },
  { n: 10, who: 'legan', date: 'Dec 15', body: body('Revenue', 'Costs') },
]

export const Longest = result({
  name: 'A document with changes and an unfinished check grows no taller after a person edits it',
  kind: 'document', content: { body: body('Revenue rose', 'Costs fell'), revisions }, edit: { body: body('Revenue rose again', 'Costs fell') }, n: 11, item: { unchecked: true },
  line: ['Document', 'Updated', '2 changes', 'Version 11', 'Check not finished'], edited: ['Document', 'Edited to version 12', 'Check not finished'], shows: 'Revenue rose again',
})

export const Checked = result({
  name: 'The points to check name the version they were made on after a person edits the document',
  kind: 'document', content: { body: body('First quarter results') }, edit: { body: body('Second quarter results') },
  item: { checks: { ran: true, entries: [{ says: 'The total differs from the source.', where: 'Costs', source: 'Page 3', quote: '' }] } },
  line: ['Document', 'Created', 'Version 1'], edited: ['Document', 'Edited to version 2'], shows: 'Second quarter results',
  file: 'Download', headings: ['Check before sending', 'Check of version 1'],
})
