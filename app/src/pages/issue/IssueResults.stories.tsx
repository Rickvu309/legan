import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { ActivityItem, Doc, DocumentVersion } from '../../../../shared/index.ts'
import { getRoute } from '../../lib/router.ts'
import { update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'

const meta = {
  title: 'Pages/Issue results',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const ID = 'ADV-77'
const SESSION = 'ses-story-results'
const MEMO = 'Research hours memo'
const DECK = 'Research hours for the board'
const LONG_FILE = 'Bao_cao_gio_nghien_cuu_hop_nhat_theo_khach_hang_va_theo_quy_nam_2026_ban_da_doi_chieu_voi_bang_cham_cong.xlsx'
const at = (minute: number) => new Date(2026, 11, 15, 9, minute).toISOString()

type Made = { file: string } | { doc: string; title: string; deck?: true; version?: Partial<DocumentVersion> }

const entryOf = (made: Made, n: number): ActivityItem => ({
  id: `act-story-${n}`, kind: 'comment', who: 'legan', at: at(n), replies: [], session: SESSION, run: `run-story-${n}`,
  ...('file' in made ? { text: 'The file is ready.', attach: [{ fileId: `file_story_${n}`, path: made.file, name: made.file }] } : { text: `Legan made “${made.title}” for this work item.`, attach: [], document: made.doc, version: 1 }),
})

const finished = (all: Made[]) => () => update(s => {
  const team = s.issues.find(i => i.id === ID)!.team
  const docs = all.flatMap((made, n) => 'doc' in made ? [{ made, n }] : [])
  return {
    activity: { ...s.activity, [ID]: [...(s.activity[ID] ?? []), ...all.map(entryOf)] },
    documents: [...docs.map(({ made, n }): Doc => ({
      id: made.doc, title: made.title, owner: null, createdBy: 'legan', updatedBy: 'legan', updatedAt: at(n), issue: ID, project: null, team, visibility: 'Workspace',
      body: [{ type: 'p', id: `${made.doc}-b1`, text: 'Hours are within the budget the client agreed to.' }], ...(made.deck && { kind: 'deck' }),
    })), ...s.documents],
    documentVersions: [...docs.map(({ made, n }): DocumentVersion => ({
      id: `ver_${made.doc}_1`, document: made.doc, n: 1, kind: made.deck ? 'deck' : 'document', reason: 'agent', by: 'legan', run: `run-story-${n}`, restoredFrom: null, rev: 1, applied: true, kept: false, title: made.title, bytes: 420, at: at(n), ...made.version,
    })), ...(s.documentVersions ?? [])],
  }
})

const FIVE: Made[] = [{ file: 'Hours by client.csv' }, { file: 'Hours by quarter.xlsx' }, { file: LONG_FILE }, { doc: 'story-hours-deck', title: DECK, deck: true }, { doc: 'story-hours-memo', title: MEMO }]

const results = async () => within(await screen.findByRole('region', { name: 'Results' }))
const names = (list: Awaited<ReturnType<typeof results>>) => list.getAllByRole('listitem').map(row => row.querySelector('.ses-doc-title')!.textContent)

export const IssueResult: Story = {
  ...page('/issue/' + ID, { setup: finished([{ doc: 'story-hours-memo', title: MEMO }]) }),
  name: 'A finished issue shows its result above the description, with Open and Download',
  play: async () => {
    const list = await results()
    await expect(list.getByText(MEMO)).toBeVisible()
    await expect(list.getByText('Document')).toBeVisible()
    await expect(list.getByText(/^Dec 15/)).toBeVisible()
    await expect(list.getByRole('button', { name: `Download ${MEMO}` })).toBeVisible()
    const description = screen.getByRole('textbox', { name: 'Description' })
    await expect(list.getByText(MEMO).compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await userEvent.click(list.getByRole('link', { name: `Open ${MEMO}` }))
    await waitFor(() => expect(getRoute().path).toBe('/document/story-hours-memo'))
  },
}

export const IssueResultFile: Story = {
  ...page('/issue/' + ID, { setup: finished([{ file: 'Hours by client.csv' }]) }),
  name: 'A run that saved a plain file shows it in the same place',
  play: async () => {
    const list = await results()
    await expect(list.getByText('Spreadsheet')).toBeVisible()
    await expect(list.getByRole('button', { name: 'Download Hours by client.csv' })).toBeVisible()
    await userEvent.click(list.getByRole('button', { name: 'Open Hours by client.csv' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Hours by client.csv' })).toBeVisible())
  },
}

export const IssueWithoutResult: Story = {
  ...page('/issue/' + ID, { setup: () => {
    finished([{ file: 'report.md' }])()
    update(s => ({ activity: { ...s.activity, [ID]: [...s.activity[ID]!, { id: 'act-story-mine', kind: 'comment', who: 'mv', text: 'The signed sheet.', at: at(9), replies: [], attach: [{ fileId: 'file_story_mine', name: 'signed.pdf' }] }] } }))
  } }),
  name: 'An issue with only attached files and a working copy shows no results',
  play: async () => {
    await expect(await screen.findByText('The signed sheet.')).toBeInTheDocument()
    await expect(screen.queryByRole('region', { name: 'Results' })).toBeNull()
  },
}

export const IssueFiveResults: Story = {
  ...page('/issue/' + ID, { setup: finished(FIVE) }),
  name: 'Five results show the newest three, and the rest behind Show all',
  play: async () => {
    const list = await results()
    await expect(names(list)).toEqual([MEMO, DECK, LONG_FILE])
    await userEvent.click(list.getByRole('button', { name: 'Show all 5' }))
    await expect(names(list)).toEqual([MEMO, DECK, LONG_FILE, 'Hours by quarter.xlsx', 'Hours by client.csv'])
    await userEvent.click(list.getByRole('button', { name: 'Show fewer' }))
    await expect(names(list)).toHaveLength(3)
  },
}

export const IssueFiveResultsDark: Story = { ...page('/issue/' + ID, { setup: finished(FIVE) }), name: 'Five results, dark', globals: { theme: 'dark' } }

export const IssueResultMarks: Story = {
  ...page('/issue/' + ID, { setup: finished([
    { doc: 'story-hours-deck', title: DECK, deck: true, version: { unchecked: true } },
    { doc: 'story-hours-memo', title: MEMO, version: { applied: false } },
  ]) }),
  name: 'A result says when its check did not finish or it was not applied',
  play: async () => {
    const list = await results()
    const [memo, deck] = list.getAllByRole('listitem')
    await expect(within(memo!).getByText('Not applied')).toBeVisible()
    await expect(within(memo!).queryByRole('button', { name: `Download ${MEMO}` })).toBeNull()
    await expect(within(deck!).getByText('Check not finished')).toBeVisible()
  },
}

export const IssueResultsAt320: Story = {
  ...inFrame('pages--issue-five-results-dark', 320, 'Five results at 320px'),
  name: 'Results at 320px show a long file name whole and keep both buttons inside the page',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--issue-five-results-dark', (found: Document) => found.querySelectorAll('.ses-made li').length === 3)
    const column = doc.querySelector('.iss-main')!.getBoundingClientRect()
    for (const el of doc.querySelectorAll('.ses-made :is(.ses-doc-title, .btn)')) {
      const { left, right } = el.getBoundingClientRect()
      await expect(left, el.textContent).toBeGreaterThanOrEqual(column.left - 8.5)
      await expect(right, el.textContent).toBeLessThanOrEqual(column.right + .5)
    }
    const name = [...doc.querySelectorAll('.ses-made .ses-doc-title')].find(el => el.textContent === LONG_FILE)!
    await expect(name.getBoundingClientRect().height, 'the long name takes more than two lines').toBeGreaterThan(2 * parseFloat(getComputedStyle(name).lineHeight))
    await expect(name.scrollHeight, 'no line of the long name is cut').toBeLessThanOrEqual(name.clientHeight)
    await expect(name.scrollWidth, 'no end of the long name is cut').toBeLessThanOrEqual(name.clientWidth)
    for (const el of [doc.documentElement, doc.querySelector('.iss-body')!]) await expect(el.scrollWidth, 'nothing scrolls sideways').toBeLessThanOrEqual(el.clientWidth)
  },
}
