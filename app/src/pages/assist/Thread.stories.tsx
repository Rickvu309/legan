import { desktopPointer } from '../../design-system/testing/pointer.tsx'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { newRun, patchRun } from './runs.ts'
import { page, pageParameters } from '../StoryPage.tsx'
import { Markdown } from './kit/Markdown.tsx'
import { holdAnswers } from './chat.tsx'
import { navigate } from '../../lib/router.ts'
import { expectNoEntranceOnLoad, watchEntrances } from '../../design-system/testing/motion.ts'
import './assist.css'
import './session.css'
import type { ChatMessage } from '../../../../shared/index.ts'

type Fixture = Omit<ChatMessage, 'steps'> & { steps?: { id?: string; tool?: string; title: string; detail?: string; status?: string }[] }

const withMessages = (id: string | null, messages: Fixture[]) => patchRun(id!, { messages: messages as ChatMessage[] })

export default {
  title: 'Pages/Work thread',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const PARAGRAPH = 'The alert email waits on the new fee table and the legal review of the new decree. Both are due this week, and nothing else blocks it.'
const answerText = (lines: number) => Array.from({ length: lines }, () => PARAGRAPH).join('\n\n')

let chatId: string | null = null
let otherChat = ''
function longChat() {
  chatId = newRun({ prompt: 'Which issues are blocking the tax alert email?' })
  const messages: ChatMessage[] = []
  for (let i = 1; i <= 10; i++) {
    messages.push({ id: `story-u${i}`, role: 'user', text: `Question ${i}: what changed on the alert email since yesterday?`, time: '9:12 AM' })
    messages.push({ id: `story-a${i}`, role: 'agent', text: answerText(3) })
  }
  patchRun(chatId!, { messages })
  return '/work/' + chatId
}

const arrive = (text = PARAGRAPH) => patchRun(chatId!, r => ({ messages: [...r.messages, { id: 'story-live-' + r.messages.length, role: 'agent', text }] }))

const wait = (ms: number) => new Promise(done => setTimeout(done, ms))
const frames = (n: number) => new Promise<void>(done => { const step = (k: number): unknown => (k ? requestAnimationFrame(() => step(k - 1)) : done()); step(n) })
const gapOf = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight

async function scroller(canvasElement: HTMLElement) {
  let el = null as HTMLElement | null
  await waitFor(() => {
    el = canvasElement.ownerDocument.querySelector<HTMLElement>('.as-sess-scroll')
    expect(el?.querySelectorAll('.as-msg').length).toBeGreaterThan(10)
  })
  await frames(2)
  return el!
}

const scrollUp = (el: HTMLElement, by: number) => {
  el.scrollTop = Math.max(0, el.scrollTop - by)
  el.dispatchEvent(new WheelEvent('wheel', { deltaY: -by, bubbles: true }))
}

const threadOf = async (canvasElement: HTMLElement) => (await scroller(canvasElement)).querySelector('.as-thread')!

export const OpenedChatHoldsStill: Story = {
  ...page('/work', { setup: longChat }),
  name: 'Thread: an opened chat moves nothing, and a new message slides in once',
  play: async ({ canvasElement }) => {
    const thread = await threadOf(canvasElement)
    await expectNoEntranceOnLoad(thread)
    const watch = watchEntrances(thread)
    arrive()
    await waitFor(() => expect(watch.entered).toHaveLength(1))
    expect(watch.entered[0]).toBe(thread.querySelector('.as-msg:last-child'))
    arrive(answerText(2))
    await waitFor(() => expect(watch.entered).toHaveLength(2))
    await wait(250)
    watch.stop()
    expect(watch.entered).toHaveLength(2)
    expect(watch.entered[1]).toBe(thread.querySelector('.as-msg:last-child'))
  },
}

export const SwitchedChatHoldsStill: Story = {
  ...page('/work', { setup: () => { longChat(); otherChat = chatId!; return longChat() } }),
  name: 'Thread: switching to another chat and back moves nothing',
  play: async ({ canvasElement }) => {
    const first = await threadOf(canvasElement)
    const back = chatId!
    for (const id of [otherChat, back]) {
      const before = canvasElement.ownerDocument.querySelector('.as-thread')
      navigate('/work/' + id)
      await waitFor(() => expect(canvasElement.ownerDocument.querySelector('.as-thread')).not.toBe(before))
      await expectNoEntranceOnLoad(await threadOf(canvasElement))
    }
    expect(first.isConnected).toBe(false)
  },
}

export const AnswerSlidesInOnce: Story = {
  ...page('/work', { setup: longChat }),
  name: 'Thread: a sent message and its answer each slide in once',
  play: async ({ canvasElement }) => {
    const thread = await threadOf(canvasElement)
    await expectNoEntranceOnLoad(thread)
    const watch = watchEntrances(thread)
    await userEvent.type(within(canvasElement.ownerDocument.body).getByRole('textbox', { name: 'Reply' }), 'And the legal review?')
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(thread.querySelector('.as-msg.agent.live')).not.toBeNull())
    await waitFor(() => expect(thread.querySelector('.as-msg.agent.live')).toBeNull(), { timeout: 2000 })
    await wait(250)
    watch.stop()
    expect(watch.entered.filter(el => el.matches('.as-msg'))).toEqual([...thread.querySelectorAll('.as-msg')].slice(-2))
  },
}

export const SmallScrollUpHolds: Story = {
  ...page('/work', { setup: longChat }),
  name: 'Thread: a small scroll up is not pulled back',
  play: async ({ canvasElement }) => {
    const el = await scroller(canvasElement)
    await waitFor(() => expect(gapOf(el)).toBeLessThanOrEqual(1))
    scrollUp(el, 20)
    await frames(2)
    const held = el.scrollTop
    arrive()
    await wait(250)
    arrive(answerText(2))
    await wait(250)
    expect(Math.abs(el.scrollTop - held)).toBeLessThanOrEqual(1)
    const pill = canvasElement.ownerDocument.querySelector<HTMLElement>('.as-latest')!
    await waitFor(() => expect(pill).toHaveAttribute('data-show'))
    expect(within(pill).getByRole('button')).toHaveTextContent('New reply')
  },
}

export const LatestFollowsArrivals: Story = {
  ...page('/work', { setup: longChat }),
  name: 'Thread: Latest follows to the end while blocks arrive',
  play: async ({ canvasElement }) => {
    const el = await scroller(canvasElement)
    scrollUp(el, el.scrollTop)
    await frames(2)
    const pill = canvasElement.ownerDocument.querySelector<HTMLElement>('.as-latest')!
    await waitFor(() => expect(pill).toHaveAttribute('data-show'))
    await userEvent.click(within(pill).getByRole('button'))
    for (let i = 0; i < 6; i++) {
      arrive(answerText(1 + (i % 3)))
      await wait(60)
    }
    await waitFor(() => expect(gapOf(el)).toBeLessThanOrEqual(1), { timeout: 2000 })
    await waitFor(() => expect(pill).not.toHaveAttribute('data-show'))
  },
}

export const SendAnchorsPrompt: Story = {
  ...page('/work', { setup: longChat }),
  name: 'Thread: a new prompt sits at the top after a send',
  beforeEach: () => {
    holdAnswers(true)
    return () => holdAnswers(false)
  },
  play: async ({ canvasElement }) => {
    const el = await scroller(canvasElement)
    scrollUp(el, el.scrollTop)
    await frames(2)
    const field = within(canvasElement.ownerDocument.body).getByRole('textbox', { name: 'Reply' })
    await userEvent.type(field, 'And the legal review?')
    await userEvent.keyboard('{Enter}')
    await frames(2)
    const prompts = el.querySelectorAll('.as-msg.user')
    const prompt = prompts[prompts.length - 1]!
    expect(prompt).toHaveTextContent('And the legal review?')
    const anchoredAt = el.scrollTop
    await Promise.all(prompt.getAnimations({ subtree: true }).map(a => a.finished))
    expect(el.scrollTop).toBe(anchoredAt)
    const offset = prompt.getBoundingClientRect().top - el.getBoundingClientRect().top
    expect(Math.abs(offset - 12)).toBeLessThanOrEqual(2)
    await userEvent.click(within(canvasElement.ownerDocument.body).getByRole('button', { name: 'Stop responding' }))
    arrive(answerText(60))
    await frames(3)
    const blocks = el.querySelectorAll('.as-msg.agent')
    const block = blocks[blocks.length - 1]!
    expect(block).toHaveTextContent(PARAGRAPH)
    expect(block.getBoundingClientRect().top - el.getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
    await waitFor(() => expect(canvasElement.ownerDocument.querySelector('.as-latest')).toHaveAttribute('data-show'))
  },
}

export const LatestKeepsFocus: Story = {
  ...page('/work', { setup: longChat }),
  name: 'Thread: Latest from the keyboard moves focus to the reply',
  play: async ({ canvasElement }) => {
    const el = await scroller(canvasElement)
    scrollUp(el, el.scrollTop)
    const pill = canvasElement.ownerDocument.querySelector<HTMLElement>('.as-latest')!
    await waitFor(() => expect(pill).toHaveAttribute('data-show'))
    within(pill).getByRole('button').focus()
    await userEvent.keyboard('{Enter}')
    const field = within(canvasElement.ownerDocument.body).getByRole('textbox', { name: 'Reply' })
    await waitFor(() => expect(field).toHaveFocus())
    await waitFor(() => expect(gapOf(el)).toBeLessThanOrEqual(1), { timeout: 1000 })
  },
}

function workedChat() {
  chatId = newRun({ prompt: 'Which issues are blocking the tax alert email?' })
  withMessages(chatId, [
    { id: 'story-u1', role: 'user', text: 'Which issues are blocking the tax alert email?', at: new Date().toISOString() },
    { id: 'story-a1', role: 'agent', worked: 90, text: PARAGRAPH, steps: [{ title: 'Searched your work' }, { title: 'Looked at issues' }] },
    { id: 'story-u2', role: 'user', text: 'And the legal review?', at: new Date().toISOString() },
    { id: 'story-a2', role: 'agent', worked: 16, text: 'Legal signs off on **Thursday**.', steps: [{ title: 'Searched your work' }] },
  ])
  return '/work/' + chatId
}

export const CopyAcrossMessages: Story = {
  ...page('/work', { setup: workedChat }),
  name: 'Thread: a selection across messages copies no controls',
  play: async ({ canvasElement }) => {
    const doc = canvasElement.ownerDocument
    let thread = null as Element | null
    await waitFor(() => {
      thread = doc.querySelector('.as-sess-scroll .as-thread')
      expect(thread?.querySelectorAll('.as-msg').length).toBe(4)
    })
    expect(thread).toHaveTextContent('Worked for 1 minute')
    const range = doc.createRange()
    range.setStartBefore(thread!.firstChild!)
    range.setEndAfter(thread!.lastChild!)
    const selection = doc.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    const copied = selection.toString()
    selection.removeAllRanges()
    expect(copied).toContain('Legal signs off on Thursday.')
    expect(copied).not.toContain('Worked for')
    expect(copied).not.toContain('Today')
  },
}

export const DemoAnswerLandsOnce: Story = {
  ...page('/work', { setup: workedChat }),
  name: 'Thread: the demo answer lands once, in the node that said Thinking',
  play: async ({ canvasElement }) => {
    const doc = canvasElement.ownerDocument
    let thread = null as Element | null
    await waitFor(() => {
      thread = doc.querySelector('.as-sess-scroll .as-thread')
      expect(thread?.querySelectorAll('.as-msg').length).toBe(4)
    })
    expect(thread!.querySelector('strong')).toHaveTextContent('Thursday')
    const seen = new Set<string>()
    const watch = new MutationObserver(() => seen.add(thread!.textContent!))
    watch.observe(thread!, { subtree: true, childList: true, characterData: true })
    const field = within(doc.body).getByRole('textbox', { name: 'Reply' })
    await userEvent.type(field, 'Which issues are blocking the alert?')
    await userEvent.keyboard('{Enter}')
    let live = null as Element | null
    await waitFor(() => {
      live = thread!.querySelector('.as-msg.agent.live')
      expect(live).toHaveTextContent('Working…')
    })
    await waitFor(() => expect(live).not.toHaveClass('live'), { timeout: 2000 })
    watch.disconnect()
    expect(live!.isConnected).toBe(true)
    expect(thread!.querySelectorAll('.as-msg.agent')[2]).toBe(live)
    expect(live!.querySelector('.as-prose')).not.toBeNull()
    expect(live!.getAnimations({ subtree: true }).filter(a => a.playState === 'running' && (a as CSSAnimation).animationName === 'as-enter')).toHaveLength(0)
    expect([...seen].some(text => /Searching your work|Looking at issues|Reading/.test(text))).toBe(false)
    expect(thread!.querySelector('.as-caret')).toBeNull()
  },
}

const WORST = [
  '## Bản tóm tắt cho đợt ra mắt quý 1',
  '',
  'Steps, with **bold**, a [link](https://example.com/launch) and a relative [notes](notes/sources.md).',
  '',
  '- [x] Draft the email',
  '- [ ] Legal review',
  '  - Pricing page copy',
  '    1. Headline',
  '    2. Body',
  '- Send on Jan 15',
  '',
  '![Open rate chart](https://example.com/chart.png)',
  '',
  '```ts',
  'export const sendAt = new Date(2027, 0, 15)',
  '```',
  '',
  '| Name | Address | Status | Owner | Due | Notes |',
  '| --- | --- | --- | --- | --- | --- |',
  '| Nguyễn Thị Minh Khai | ' + 'a'.repeat(60) + '@example.com | In review | Legal | Jan 15 | Waiting on the new terms |',
  '',
  'https://example.com/' + 'x'.repeat(240),
].join('\n')

const fadesOf = (box: Element) => {
  const style = getComputedStyle(box)
  const [slid = '0'] = style.maskPosition.split(', ')
  const [, spare = '0'] = /calc\(100% \+ ([\d.]+)px\)/.exec(style.maskSize.split(', ')[1] ?? '') ?? []
  const drawn = style.maskImage !== 'none'
  return { drawn, left: drawn ? Math.round(32 + parseFloat(slid)) : 0, right: drawn ? Math.round(32 - parseFloat(spare)) : 0 }
}
const NO_FADE = { drawn: false, left: 0, right: 0 }

const WIDE_AND_SHORT_TABLE = [
  '| Client | Address | Status | Owner | Due | Notes |',
  '| --- | --- | --- | --- | --- | --- |',
  '| Riverside | Hanoi | In review | Legal | Jan 15 | Waiting on the new terms |',
  '',
  'Two dates are left.',
  '',
  '| Step | Due |',
  '| --- | --- |',
  '| Send | Jan 15 |',
].join('\n')

export const MarkdownTableFades: Story = {
  name: 'A chat table wider than the chat fades each edge that hides columns, and no edge while it has the focus or when it fits',
  render: () => <div className="as-prose" style={{ width: '100%', maxWidth: 320, padding: 24, boxSizing: 'border-box' }}><Markdown text={WIDE_AND_SHORT_TABLE} /></div>,
  parameters: { layout: 'padded' },
  play: async ({ canvasElement }) => {
    const [wide, short] = within(canvasElement).getAllByRole('region', { name: 'Table' })
    await expect(short!.scrollWidth, 'the short table fits the chat').toBeLessThanOrEqual(short!.clientWidth)
    await waitFor(() => expect(fadesOf(wide!), 'at the start only the right edge fades').toEqual({ drawn: true, left: 0, right: 32 }))
    await expect(fadesOf(short!), 'a table that fits has no fade').toEqual(NO_FADE)
    wide!.scrollLeft = (wide!.scrollWidth - wide!.clientWidth) / 2
    await waitFor(() => expect(fadesOf(wide!), 'in the middle both edges fade').toEqual({ drawn: true, left: 32, right: 32 }))
    wide!.focus({ preventScroll: true })
    await waitFor(() => expect(fadesOf(wide!), 'in focus no edge fades').toEqual(NO_FADE))
    wide!.blur()
    wide!.scrollLeft = wide!.scrollWidth
    await waitFor(() => expect(fadesOf(wide!), 'at the end only the left edge fades').toEqual({ drawn: true, left: 32, right: 0 }))
  },
}

export const MarkdownWorstCase: Story = {
  name: 'Markdown worst case',
  render: () => <div className="as-prose" style={{ width: '100%', maxWidth: 560, padding: 24, boxSizing: 'border-box' }}><Markdown text={WORST} breaks /></div>,
  parameters: { layout: 'padded' },
  play: async ({ canvasElement }) => {
    const md = canvasElement.querySelector<HTMLElement>('.as-md')!
    expect(md.querySelector('.cblock-lang')).toHaveTextContent('ts')
    expect(md.querySelector('ul li ul')).not.toBeNull()
    expect(md.querySelector('ul ul ol')).not.toBeNull()
    expect(md.querySelectorAll('li.as-md-task')).toHaveLength(2)
    expect(within(md).getByRole('checkbox', { name: 'Draft the email' })).toHaveAttribute('aria-checked', 'true')
    expect(within(md).getByRole('checkbox', { name: 'Legal review' })).toHaveAttribute('aria-checked', 'false')
    expect(md.textContent).not.toContain('[ ]')
    expect(md.textContent).not.toContain('!Open')
    expect(within(md).getByRole('link', { name: 'Open rate chart' })).toBeVisible()
    expect(md.querySelectorAll('img, picture, iframe, video, audio, object, embed, link')).toHaveLength(0)
    expect(md.textContent).toContain('notes')
    expect(getComputedStyle(md.querySelector('a')!).textDecorationLine).toBe('underline')
    expect(md.scrollWidth).toBeLessThanOrEqual(md.clientWidth + 1)
    const nested = md.querySelector('ul ul')
    expect(getComputedStyle(nested!).marginBottom).toBe('0px')
    const legal = within(md).getByRole('checkbox', { name: 'Legal review' }).closest('li')!
    const label = [...legal.childNodes].find(n => n.nodeType === 3 && n.textContent!.trim())
    const range = md.ownerDocument.createRange()
    range.selectNodeContents(label!)
    expect(legal.querySelector('.as-md-sub > li')!.getBoundingClientRect().left).toBeGreaterThan(range.getBoundingClientRect().left)
    const status = [...md.querySelectorAll('th')].find(th => th.textContent === 'Status')
    expect(status!.getClientRects()[0]!.height).toBeLessThan(40)
  },
}

function failedStepChat() {
  chatId = newRun({ prompt: 'Read the recipient lists' })
  withMessages(chatId, [
    { id: 'story-u1', role: 'user', text: 'Read the recipient lists', at: new Date().toISOString() },
    {
      id: 'story-a1', role: 'agent', worked: 40, text: 'Two lists read, one could not be opened.',
      steps: [
        { id: 'step-1', tool: 'Read', title: 'Read recipients-1.csv', status: 'done' },
        { id: 'step-2', tool: 'Read', title: 'Read recipients-2.csv', status: 'error' },
      ],
    },
  ])
  return '/work/' + chatId
}

export const FailedStepListedFirst: Story = {
  ...page('/work', { setup: failedStepChat }),
  name: 'Thread: a failed step is listed first and marked',
  play: async ({ canvasElement }) => {
    const doc = canvasElement.ownerDocument
    await userEvent.click(await within(doc.body).findByRole('button', { name: /Worked for/ }))
    const list = await waitFor(() => within(doc.body).getByRole('list', { name: 'Tool steps' }))
    const rows = within(list).getAllByRole('listitem')
    await waitFor(() => expect(rows[0]).toBeVisible())
    expect(rows.map(r => r.textContent)).toEqual(['Read recipients-2.csvFailed', 'Read recipients-1.csv'])
    expect(rows[0]).toHaveClass('is-failed')
    expect(doc.querySelector('.as-worked .as-tools-fold')).toBeNull()
  },
}

function twoAnswers() {
  chatId = newRun({ prompt: 'Which issues block the tax alert email?' })
  const at = new Date().toISOString()
  withMessages(chatId, [
    { id: 'story-u1', role: 'user', text: 'Which issues block the tax alert email?', at },
    { id: 'story-a1', role: 'agent', worked: 6, text: 'ADV-1, **Draft the client tax alert**, is in review. Nothing else blocks it.', cites: [{ kind: 'issue', id: 'ADV-1', label: 'ADV-1', to: '/issue/ADV-1' }], steps: [{ title: 'Looked at issues', detail: 'ADV-1' }] },
    { id: 'story-u2', role: 'user', text: 'Who reviews it?', at },
    { id: 'story-a2', role: 'agent', worked: 4, text: 'The client partner reviews it this week.', steps: [{ title: 'Searched your work' }] },
  ])
  return '/work/' + chatId
}

export const ActionsAtRest: Story = {
  decorators: [desktopPointer],
  ...page('/work', { setup: twoAnswers }),
  name: 'Thread: actions show at rest only under the latest answer',
  play: async ({ canvasElement }) => {
    const doc = canvasElement.ownerDocument
    await waitFor(() => expect(doc.querySelectorAll('.as-sess-scroll .as-msg')).toHaveLength(4))
    const [u1, a1, u2, a2] = doc.querySelectorAll<HTMLElement>('.as-sess-scroll .as-msg')
    const shown = (msg: HTMLElement | undefined) => getComputedStyle(msg!.querySelector('.as-msg-acts')!).opacity
    await waitFor(() => expect([u1, a1, u2, a2].map(shown)).toEqual(['0', '0', '0', '1']))
    const reply = within(doc.body).getByRole('textbox', { name: 'Reply' })
    await userEvent.type(reply, 'Draft answer')
    await userEvent.click(within(u1!).getByRole('button', { name: 'Edit message' }))
    await waitFor(() => expect(reply).toHaveValue('Which issues block the tax alert email?'))
    await waitFor(() => expect(reply).toHaveFocus())
    await userEvent.clear(reply)
    within(a1!).getByRole('button', { name: 'Copy message' }).focus()
    await waitFor(() => expect(shown(a1)).toBe('1'))
    const links = within(a1!).getAllByRole('link', { name: 'ADV-1' })
    expect(links).toHaveLength(1)
    expect(links[0]!.closest('.as-prose')).not.toBeNull()
    expect(links[0]!.getAttribute('href')).toMatch(/issue\/ADV-1$/)
    expect(a1!.querySelector('.as-cites')).toBeNull()
  },
}
