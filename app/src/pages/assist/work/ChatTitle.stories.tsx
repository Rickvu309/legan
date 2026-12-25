import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor } from 'storybook/test'
import type { AgentSession } from '../../../../../shared/index.ts'
import { update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'

export default {
  title: 'Pages/Chat title',
  id: 'pages-chat-title',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const WHOLE = 'Ữ Ẫ: nghị quyết về hạn ngạch gạo'
const LONG = 'Công văn đề nghị Sở Kế hoạch và Đầu tư gia hạn giấy chứng nhận đăng ký doanh nghiệp, kèm biên bản họp Hội đồng thành viên và phương án điều chỉnh vốn điều lệ cho cả ba chi nhánh ở Đà Nẵng, Cần Thơ, Huế'

const chat = (title: string) => page('/workbench/story-title', {
  setup: () => update(s => ({
    agentSessions: [{
      id: 'story-title', issue: null, document: null, project: null, title, creator: s.session.me, createdAt: new Date().toISOString(), seenAt: new Date().toISOString(), agent: 'claude', sessionId: null, plan: null,
      activities: [{ id: 'title-prompt', runId: 'run-title', at: new Date().toISOString(), type: 'prompt', body: title }],
      runs: [{ id: 'run-title', state: 'done', startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), agent: 'claude', model: 'sonnet' }],
    } satisfies AgentSession, ...s.agentSessions],
  })),
})

async function showsWholeLetters(doc: Document) {
  await doc.fonts.ready
  const name = await waitFor(() => {
    const found = doc.querySelector<HTMLElement>('.as-sess-name')
    expect(found).not.toBeNull()
    return found!
  })
  const style = doc.defaultView!.getComputedStyle(name)
  const context = doc.createElement('canvas').getContext('2d')!
  context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  const ink = context.measureText(name.textContent)
  const text = doc.createRange()
  text.selectNodeContents(name)
  const line = text.getBoundingClientRect(), box = name.getBoundingClientRect()
  const baseline = (line.top + line.bottom + ink.fontBoundingBoxAscent - ink.fontBoundingBoxDescent) / 2
  await expect(box.top, 'the marks above the letters are inside the box').toBeLessThanOrEqual(baseline - ink.actualBoundingBoxAscent)
  await expect(box.bottom, 'the dots and tails below the letters are inside the box').toBeGreaterThanOrEqual(baseline + ink.actualBoundingBoxDescent)
  await expect(name.closest('.panel-head')!.getBoundingClientRect().height).toBe(44)
  throw new Error('picture')
}

export const Whole: Story = { ...chat(WHOLE), name: 'Chat title in Vietnamese', play: ({ canvasElement }) => showsWholeLetters(canvasElement.ownerDocument) }
export const Long: Story = { ...chat(LONG), name: 'Chat title in Vietnamese, too long for the header', play: ({ canvasElement }) => showsWholeLetters(canvasElement.ownerDocument) }
export const Phone: Story = {
  ...inFrame('pages-chat-title--long', 320, 'Chat title at 320px'),
  name: 'Chat title in Vietnamese at 320px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-chat-title--long', d => d.querySelector('.as-sess-name'))
    await showsWholeLetters(doc)
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(320)
  },
}
