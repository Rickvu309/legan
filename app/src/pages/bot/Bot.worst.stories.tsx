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
import { entry, facts, issueOf, NOW, scripted, sessionOf } from './testing/day.ts'

const FILE_NAME = 'Bien_ban_hop_khach_hang_quy_4_ban_cuoi_da_duyet_2026_v12.pdf'
const ADDRESS = 'bartholomew.fitzgerald@northwindindustriesholdings.example.com'
const COMPUTER = 'Meeting_Room_Workstation_Building_4_Second_Floor'
const WORK = [{ id: 'EVT-310', title: FILE_NAME, state: 'Needs you' as const }]

const at = (hour: number, minute: number) => new Date(2026, 4, 21, hour, minute)

function InApp({ source }: { source: Source }) {
  useState(() => {
    reset()
    update(state => ({
      session: { ...state.session, signedIn: true },
      issues: [...WORK.map(issueOf), ...state.issues],
      agentSessions: WORK.map(sessionOf),
    }))
    navigate('/bot', { replace: true })
  })
  return <OverlayHost><WorkspaceFrame area="home" sidebar={<HomeSidebar />}><Bot source={source} /></WorkspaceFrame></OverlayHost>
}

const show = (source: () => Source) => ({
  render: function Shown() {
    const [from] = useState(source)
    return <InApp source={from} />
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

export const Buttons: Story = {
  ...show(() => ({
    ...scripted({ work: [], entries: [
      entry({ at: at(10, 0), kind: 'notice', subkind: 'failed', itemId: 'EVT-310', channel: 'telegram', heldBack: 'daily_limit', text: `EVT-310 ${FILE_NAME} did not finish: ${ADDRESS} 🙏🏽`, content: { retry: 'run-1' } }),
      entry({ at: at(10, 1), text: 'Ừ', content: { undo: true } }),
    ] }),
    undo: () => Promise.resolve({ said: `All right, I stopped the work on ${FILE_NAME}.` }),
  })),
  name: 'The buttons under long and very short messages',
}
export const ButtonsPhone: Story = {
  ...inFrame('pages-bot-worst-case--buttons', 320, 'The buttons under long and very short messages on a small phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-bot-worst-case--buttons', found => found.querySelector('.bot-act .btn'))
    await doc.fonts.ready
    await userEvent.click(within(doc.body).getByRole('button', { name: 'Not this' }))
    await waitFor(() => expect(doc.querySelectorAll('.bot-act')[1]?.textContent).toMatch(/I stopped/))
    for (const part of doc.querySelectorAll('.as-msg :is(.as-md, .bot-said)')) if (linesOf(part).length) await staysInside(part, part.closest('.as-msg')!, part.textContent)
    for (const [i, message] of [...doc.querySelectorAll('.as-msg')].entries()) {
      const next = doc.querySelectorAll('.as-msg')[i + 1]
      if (next) await expect(message.querySelector('.bot-meta')!.getBoundingClientRect().bottom, 'the time ends above the next message').toBeLessThanOrEqual(next.getBoundingClientRect().top)
    }
  },
}

export const LongAttachment: Story = {
  ...show(() => scripted({ work: [], entries: [
    entry({ at: at(9, 20), text: 'Here are the minutes.', content: { files: [{ name: FILE_NAME, fileId: 'minutes' }] } }),
  ] })),
}

export const LongAttachmentPhone = onSmallPhone('long-attachment', 'Long attachment on a small phone', 'button.as-attached', 'article', 'File name')

const VIETNAMESE = 'Khách hàng luôn muốn nhận biên bản họp đã duyệt trước 9 giờ sáng thứ Hai, kèm bản dịch tiếng Anh.'

export const Correcting: Story = {
  ...show(() => ({
    ...scripted({ work: [], entries: [] }),
    facts: () => Promise.resolve(facts({
      facts: [{ id: 'fact-2', text: FILE_NAME, savedAt: at(9, 5).toISOString() }, { id: 'fact-1', text: VIETNAMESE, savedAt: at(9, 0).toISOString() }],
      closed: [{ id: 'fact-0', text: `${ADDRESS} 🙏🏽`, savedAt: at(8, 0).toISOString(), closedAt: at(9, 0).toISOString(), replacedBy: 'fact-1' }],
    })),
  })),
  name: 'Correcting a file name, beside a Vietnamese note with an older version',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Bot settings' }))
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Older version' }))
    await userEvent.click(within(canvasElement).getByRole('button', { name: `Correct “${FILE_NAME}”` }))
    const field = within(canvasElement).getByRole('textbox', { name: 'What to remember' })
    await userEvent.type(field, ` ${VIETNAMESE}`)
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Save' }))
    const alert = await within(canvasElement).findByRole('alert')
    alert.scrollIntoView({ block: 'center' })
    await expect(field).toHaveValue(`${FILE_NAME} ${VIETNAMESE}`)
    await expect(field.scrollHeight, 'the whole text shows').toBeLessThanOrEqual(field.clientHeight + 1)
    const card = field.closest('.setlist-card')!
    for (const text of canvasElement.querySelectorAll('.bot-fact .setlist-label, .bot-fact-older li')) await staysInside(text, card, text.textContent)
  },
}
export const CorrectingPhone = onSmallPhone('correcting', 'Correcting a long note on a small phone', '.bot-fact-older li', '.bot-fact', 'the older version')
