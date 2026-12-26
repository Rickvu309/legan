import type { Meta, StoryObj } from '@storybook/react-vite'
import type { ReactNode } from 'react'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { RunStep, WorkSessionPreview, WorkSessionTree } from '../design-system/index.ts'
import { STORY_NOW, atClock } from '../design-system/testing/clock.ts'
import { update, type AppState } from '../lib/store.ts'
import { cutsBetween, measured, NAME, type Place } from '../design-system/testing/lettersWhole.ts'
import { page, pageParameters } from './StoryPage.tsx'

export default {
  title: 'Pages/Names on one line',
  id: 'pages-names',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const PROJECT = 'q1-launch', TEAM = 'mkt'

const CHAT = {
  id: 'run-names', kind: 'chat', title: NAME, prompt: NAME, issue: 'ADV-82', model: null, team: TEAM, project: null, status: 'ready',
  startedAt: '9:40 AM', createdAt: '2026-12-18T09:40:00.000Z', updatedAt: '2026-12-18T09:41:00.000Z', sources: [], files: [], sessionOnly: true,
  messages: [{ id: 'names-asked', role: 'user', text: NAME }, { id: 'names-said', role: 'agent', text: 'Done.', cites: [], steps: [], worked: 2 }],
} as unknown as AppState['runs'][number]

const named = () => update(s => ({
  people: s.people.map(one => ({ ...one, name: NAME })),
  teams: s.teams.map(one => one.id === TEAM ? { ...one, name: NAME } : one),
  projects: s.projects.map(one => one.id === PROJECT ? { ...one, name: NAME, milestones: [{ id: 'names-milestone', name: NAME, date: 'Jan 15', done: false, count: 0, total: 0 }] } : one),
  issues: s.issues.map(one => ({ ...one, title: NAME })),
  documents: s.documents.map(one => ({ ...one, title: NAME, body: [{ id: 'names-body', type: 'p', text: `${NAME} kiosk` }] })),
  agentSessions: s.agentSessions.map(one => ({ ...one, title: NAME })),
  runs: [CHAT, ...s.runs],
  inbox: s.inbox.map(one => ({ ...one, kind: 'mention', line: NAME, body: { ...one.body, text: NAME } })) as AppState['inbox'],
  recents: [NAME],
  requirements: (s.requirements ?? []).map(one => ({ ...one, title: NAME })),
  orgViews: s.orgViews.map(one => ({ ...one, name: NAME })),
}))

const place = (name: string, path: string, box: string, row: string, height: number, open?: Place['open']): Story => ({
  ...page(path, { setup: named }),
  name,
  play: measured({ box, row, height, ...(open && { open }) }),
})

const part = (name: string, drawn: ReactNode, box: string, row: string, height?: number): Story => ({
  render: () => <div style={{ width: 360, padding: 16, background: 'var(--raised)' }}>{drawn}</div>,
  name,
  play: measured({ box, row, ...(height && { height }) }),
})

const HEAD = '.panel-head'

export const HeaderPlain = place('A name in a page header, a saved view', '/view/launch-by-owner', `${HEAD} .crumb-item:not(.crumb-parent) .crumb-label`, HEAD, 44)
export const HeaderIssue = place('A name in a page header, an issue', '/issue/ADV-82', '.iss-crumb-title', HEAD, 44)
export const HeaderIssueTeam = place('A name in a page header, the team of an issue', '/issue/ADV-82', '.iss-crumb-team-name', HEAD, 44)
export const HeaderProject = place('A name in a page header, a project', `/project/${PROJECT}`, `${HEAD} .crumb-item:not(.crumb-parent) .ws-crumb-name`, HEAD, 44)
export const HeaderDocument = place('A name in a page header, a document', '/document/q1-brief', '.ws-crumb-title', HEAD, 44)
export const HeaderTeamIssues = place('A name in a page header, the issues of a team', `/team/${TEAM}/issues`, `${HEAD} .il-crumb`, HEAD, 44)

export const ListGroup = place('A name over a group of issues', '/view/launch-by-owner', '.list-label', '.group-head', 36)
export const ListIssues = place('A name in a list of issues', `/team/${TEAM}/issues`, '.issue-row .title', '.issue-row', 44)
export const ListProjectIssues = place('A name in the issues of a project', `/project/${PROJECT}?tab=issues`, '.issue-row .title', '.issue-row', 44)
export const ListIssueWithParent = place('A name in a list of issues, an issue with a parent', `/team/${TEAM}/issues`, '.issue-title', '.issue-row', 44)
export const ListIssueParent = place('A name of the parent of an issue', `/team/${TEAM}/issues`, '.issue-parent > span', '.issue-row', 44)
export const ListChats = place('A name in the list of chats', '/workbench/email', '.wsess-item-title', '.wsess-item', 55)
export const ListChatGroup = place('A name over a group of chats', '/workbench/email', '.wsess-group-label', '.wsess-group-head', 28)
export const ListInbox = place('A name in the inbox', '/inbox', '.as-row-title', '.in-row', 52)
export const ListInboxLine = place('A name in the second line of the inbox', '/inbox', '.as-row-line', '.in-row', 52)
export const ListDocumentGroup = place('A name over a group of documents', '/documents?tab=mine', '.ws-gh-label', '.ws-gh', 36)
export const ListDocuments = place('A name in a list of documents', '/documents', '.ws-row .wx-n a', '.ws-row', 48)
export const ListDocumentPlace = place('A name of the place of a document', '/documents', '.ws-row .wx-w > span:last-child', '.ws-row', 48)

export const DetailProperty = place('A name in a property', '/issue/ADV-82', '.proplist-value', '.proplist-row', 28)
export const DetailResource = place('A name in the resources of a project', `/project/${PROJECT}`, '.ws-resdocs .reslink-title', '.reslink', 32)
export const DetailMilestone = place('A name of a milestone', `/project/${PROJECT}`, '.ws-mname', '.ws-mrow', 32)

const earlier = async () => userEvent.click(await screen.findByRole('button', { name: /earlier/ }, { timeout: 8000 }))
export const InboxLatest = place('A name in the latest notification', '/inbox/n1', '.in-latest-text .in-event-line', HEAD, 44)
export const InboxLatestQuote = place('A name in the words of the latest notification', '/inbox/n1', '.in-latest-text .in-event-quote', HEAD, 44)
export const InboxEarlier = place('A name in the earlier notifications', '/inbox/n1', '.in-event-text .in-event-line', '.in-event', 28, earlier)
export const InboxEarlierQuote = place('A name in the words of the earlier notifications', '/inbox/n1', '.in-event-text .in-event-quote', '.in-event', 28, earlier)

export const SearchName = place('A name in the search results', '/search?q=gao&type=issues', '.as-s-name', '.as-s-row', 40)
export const SearchContext = place('A name beside a search result', '/search?q=gao&type=documents', '.as-s-ctx-text', '.as-s-row', 40)
export const SearchTeam = place('A name of the team of a search result', '/search?q=gao&type=issues', '.as-s-team-name', '.as-s-row', 40)
export const SearchLine = place('A name in the line a search found', '/search?q=kiosk&type=documents', '.as-s-match', '.as-s-row', 52)
export const SearchRecent = place('A name in the recent searches', '/search', '.as-s-term', '.as-s-recent', 32)

export const PanelTitle: Story = {
  ...page('/issue/ADV-82', { setup: () => {
    named()
    update({ agentPanel: { key: 'names', path: '/issue/ADV-82', issue: 'ADV-82', chatId: CHAT.id } as AppState['agentPanel'] })
  } }),
  name: 'A name in the header of the agent panel',
  play: measured({ box: '.ap-title', row: '.ap-head', height: 44 }),
}
export const Mention: Story = {
  ...page('/requirement/REQ-1', { now: atClock(STORY_NOW), setup: named }),
  name: 'A name in the list of records to mention',
  play: measured({ box: '.as-mention-title', row: '[role=option]', height: 32, open: async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Agent' }, { timeout: 8000 }))
    await userEvent.type(await within(await screen.findByRole('complementary', { name: 'Agent' })).findByRole('textbox'), '@nghi')
  } }),
}

export const RunStepTitle = part('A name of a run step', <RunStep title={NAME} detail={NAME} />, '.wsess-step-title', '.wsess-step-head', 32)
export const RunStepDetail = part('A name in the detail of a run step', <RunStep title="Read" detail={NAME} />, '.wsess-step-detail', '.wsess-step-head', 32)
export const PreviewArtifact = part('A name in the preview of a chat', <WorkSessionPreview state="Finished" artifacts={[{ icon: 'docRow', label: NAME }]} />, '.wsess-preview-artifact-label', '.wsess-preview-artifact', 28)

const TALL = 'Ữ Ẫ Ặ Ỗ Ệ ậ ệ ợ ỵ g'
const LONG = `${TALL}: nghị quyết về hạn ngạch gạo và kế hoạch kiểm kê cuối năm`

const middle = (box: DOMRect) => box.top + box.height / 2

function hits(line: DOMRect, wanted: Element) {
  const top = middle(line) - 8
  return Array.from({ length: 16 }, (_, i) => wanted.contains(document.elementFromPoint(line.left + 4, top + i + .5))).filter(Boolean).length
}

export const ChatRow: Story = {
  render: () => (
    <nav aria-label="Chats" style={{ width: 244, padding: 12, background: 'var(--shell)' }}>
      <WorkSessionTree items={[{ id: 'long', title: LONG, subtitle: LONG }, { id: 'short', title: TALL, subtitle: TALL }]} />
    </nav>
  ),
  name: 'Both lines of a chat keep their letters, their place, their fade and their clicks',
  play: async ({ canvasElement }) => {
    await document.fonts.ready
    const rows = [...canvasElement.querySelectorAll<HTMLElement>('.wsess-item')]
    await expect(rows).toHaveLength(2)
    for (const row of rows) {
      const isLong = row === rows[0]
      const lines = [row.querySelector<HTMLElement>('.wsess-item-title')!, row.querySelector<HTMLElement>('.wsess-item-sub')!] as const
      const words = lines.map(line => line.firstChild as Text)
      for (const text of words) await expect(cutsBetween(text, row).join('; '), 'what is cut').toBe('')
      const places = () => [row, ...row.querySelectorAll('.wsess-item-link, .wsess-item-line, .wsess-item-subline'), ...words.map(text => {
        const range = document.createRange()
        range.selectNodeContents(text)
        return range
      })].map(one => { const { x, y, width, height } = one.getBoundingClientRect(); return [x, y, width, height].join(' ') })
      const now = places()
      for (const line of lines) Object.assign(line.style, { marginBlock: '0', paddingBlock: '0' })
      const before = places()
      for (const line of lines) Object.assign(line.style, { marginBlock: '', paddingBlock: '' })
      await expect(now, 'nothing moves or changes its size').toEqual(before)
      await expect(row.getBoundingClientRect().height).toBe(55)
      for (const line of lines) await waitFor(() => expect(getComputedStyle(line).maskImage !== 'none', `${line.className} fades`).toBe(isLong))
      const [title, sub] = lines
      const over = (line: HTMLElement) => { const box = line.getBoundingClientRect(), style = getComputedStyle(line); return new DOMRect(box.left, box.top + parseFloat(style.paddingTop), box.width, 16) }
      await expect(hits(over(title), title.closest('.wsess-item-link')!), 'the pixels of the title that open the chat').toBe(16)
      await expect(hits(over(sub), sub), 'the pixels of the second line that are its own').toBe(16)
    }
  },
}
