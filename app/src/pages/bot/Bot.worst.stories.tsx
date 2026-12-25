import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { useState } from 'react'
import { OverlayHost } from '../../design-system/index.ts'
import { atClock } from '../../design-system/testing/clock.ts'
import { navigate } from '../../lib/router.ts'
import { reset, update } from '../../lib/store.ts'
import { HomeSidebar, WorkspaceFrame } from '../../shell/Shell.tsx'
import { frameReady, inFrame, pageParameters } from '../StoryPage.tsx'
import { Bot } from './Bot.tsx'
import type { Source } from './conversation.ts'
import { entry, issueOf, notices, NOW, scripted, sessionOf } from './testing/day.ts'

const FILE_NAME = 'Bien_ban_hop_khach_hang_quy_4_ban_cuoi_da_duyet_2026_v12.pdf'
const ADDRESS = 'bartholomew.fitzgerald@northwindindustriesholdings.example.com'
const COMPUTER = 'Meeting_Room_Workstation_Building_4_Second_Floor'
const WORK = [{ id: 'EVT-310', title: FILE_NAME, state: 'Needs you' as const }]

const at = (hour: number, minute: number) => new Date(2026, 4, 21, hour, minute)

function InApp({ source, path }: { source: Source; path: string }) {
  useState(() => {
    reset()
    update(state => ({
      session: { ...state.session, signedIn: true },
      issues: [...WORK.map(issueOf), ...state.issues],
      agentSessions: WORK.map(sessionOf),
    }))
    navigate(path, { replace: true })
  })
  return <OverlayHost><WorkspaceFrame area="home" sidebar={<HomeSidebar />}><Bot source={source} /></WorkspaceFrame></OverlayHost>
}

const show = (source: () => Source, path = '/bot') => ({
  render: function Shown() {
    const [from] = useState(source)
    return <InApp source={from} path={path} />
  },
})

export default {
  title: 'Pages/Bot/Worst case',
  tags: ['!autodocs'],
  parameters: pageParameters,
  beforeEach: atClock(NOW.toISOString()),
} satisfies Meta

type Story = StoryObj

function linesOf(node: Element): DOMRect[] {
  const text = node.ownerDocument.createRange()
  text.selectNodeContents(node)
  return [...text.getClientRects()].filter(line => line.width > 0)
}

async function staysInside(text: Element, box: Element, what: string) {
  const end = Math.max(...linesOf(text).map(line => line.right))
  await expect(end, `${what} ends inside its box`).toBeLessThanOrEqual(box.getBoundingClientRect().right + 1)
}

const onSmallPhone = (id: string, name: string, text: string, box: string, what: string): Story => ({
  ...inFrame(`pages-bot-worst-case--${id}`, 320, name),
  name,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, `pages-bot-worst-case--${id}`, found => found.querySelector(text))
    await doc.fonts.ready
    const found = doc.querySelector(text)!
    await staysInside(found, found.closest(box)!, what)
  },
})

export const Mail: Story = {
  ...show(() => scripted({ work: [], entries: [
    entry({ at: at(9, 2), kind: 'card', subkind: 'mail', author: 'person', origin: 'outside', channel: 'email', content: { subject: null, from: { name: 'Ý', address: 'y@example.com' }, files: [] } }),
    entry({ at: at(9, 10), author: 'person', text: 'Nhờ bạn gửi biên bản họp đã duyệt cho khách, cảm ơn nhiều nhé 🙏🏽' }),
    entry({ at: at(9, 12), kind: 'card', subkind: 'mail', channel: 'email', content: { subject: FILE_NAME, to: ADDRESS, files: [FILE_NAME] } }),
  ] })),
  name: 'Mail with a file name as its subject and a long address',
}
const SENT = '.as-msg:last-of-type .bot-card'
export const MailSubject = onSmallPhone('mail', 'A long mail subject on a small phone', `${SENT} .bot-subject .txt`, '.bot-content', 'the subject')
export const MailAddress = onSmallPhone('mail', 'A long mail address on a small phone', `${SENT} .txt.bot-address`, '.bot-content', 'the address')

export const Work: Story = {
  ...show(() => scripted({ work: [], entries: [
    entry({ at: at(9, 20), kind: 'notice', subkind: 'needs_you', itemId: 'EVT-310', text: 'Bạn muốn gửi bản này cho ai?' }),
  ] })),
  name: 'Work with a file name as its title',
}
export const WorkTitle = onSmallPhone('work', 'A long work title on a small phone', '.bot-work-title', '.bot-work-title', 'the title')

export const Waiting: Story = {
  ...show(() => scripted({ work: [], entries: [entry({ at: at(9, 20), author: 'person', text: 'Còn bao nhiêu chỗ?' })], state: { account: 'story', on: true, until: `${COMPUTER} is on`, answering: null } })),
  name: 'Waiting for a computer with a long name',
}
export const WaitingName = onSmallPhone('waiting', 'A long computer name on a small phone', '.bot-offline .txt', '.bot-offline', 'the name of the computer')

export const NothingFound: Story = {
  ...show(() => scripted({ work: [], entries: [entry({ at: at(9, 20), text: 'The guest list is ready.' })] }), '/bot?open=search'),
  name: 'No message matches a long file name',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('searchbox', { name: 'Search messages' }))
    await userEvent.paste(`${FILE_NAME}_${FILE_NAME}`)
    const none = await within(canvasElement).findByText(/^No messages match/)
    await document.fonts.ready
    await staysInside(none, none.closest('.bot-find')!, 'the words that were searched')
  },
}

export const NoticeTime: Story = {
  ...show(() => scripted({ work: [], entries: (['failed', 'due', 'finished', 'needs_you'] as const).map((subkind, i) => entry({
    at: at(10, 10 + i), kind: 'notice', subkind, channel: 'telegram', heldBack: 'daily_limit', text: 'Danh sách khách mời: 1.284 người.',
  })) })),
  name: 'The reason of a notice and its time do not overlap',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelectorAll('.bot-notice')).toHaveLength(4))
    await document.fonts.ready
    for (const message of canvasElement.querySelectorAll('.as-msg')) {
      const meta = message.querySelector('.bot-meta')!.getBoundingClientRect()
      const under = linesOf(message.querySelector('.bot-notice .txt')!).filter(line => Math.min(line.bottom, meta.bottom) - Math.max(line.top, meta.top) > 4)
      await expect(Math.max(0, ...under.map(line => line.right)), 'the reason ends before the time starts').toBeLessThanOrEqual(meta.left)
    }
  },
}

export const Settings: Story = {
  ...show(() => ({
    ...scripted({ work: [] }),
    notices: () => Promise.resolve(notices({ dailyLimit: 100, note: '23:59', noteTakesOver: true, zone: { own: 'America/Argentina/ComodRivadavia', workspace: 'Asia/Ho_Chi_Minh', used: 'America/Argentina/ComodRivadavia' }, pause: { since: at(9, 0).toISOString(), until: new Date(2026, 11, 28, 22, 30).toISOString() } })),
    facts: () => Promise.resolve(['Ý', 'Chị Nguyễn Thị Ngọc Huyền thích trà sen, không đường 🍵', FILE_NAME, ADDRESS, 'We never order more than 60 chairs. '.repeat(13)].map((text, i) => ({ id: `fact-${i}`, text, savedAt: at(9, i).toISOString() }))),
  }), '/bot?open=settings'),
  name: 'Bot settings with long values',
}
export const SettingsPhone: Story = {
  ...inFrame('pages-bot-worst-case--settings', 320, 'Bot settings with long values on a small phone'),
  name: 'Bot settings with long values on a small phone',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-bot-worst-case--settings', found => found.querySelector('.bot-fact'))
    await doc.fonts.ready
    for (const part of doc.querySelectorAll('.bot-settings :is(.setlist-label, .setlist-note)')) await staysInside(part, part.closest('.setlist-row')!, part.textContent)
    for (const control of doc.querySelectorAll('.bot-settings .setlist-control > *')) {
      const row = control.closest('.setlist-row')!.getBoundingClientRect()
      await expect(control.getBoundingClientRect().right, 'a control ends inside its row').toBeLessThanOrEqual(row.right + 1)
    }
  },
}
