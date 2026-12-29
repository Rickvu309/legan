import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import type { AgentSession } from '../../../../shared/index.ts'
import { update } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'

export default {
  title: 'Pages/Check reply',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const RUN = 'run-check-reply'
const REPLY = 'Báo cáo đã xong, nhưng việc đối chiếu với các tệp của bạn không hoàn tất.'
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

function setup() {
  update(s => ({
    agentSessions: [{
      id: 'story-check-reply', issue: null, document: null, project: null, title: 'Báo cáo hợp đồng thuê nhà', creator: s.session.me, createdAt: ago(9), seenAt: ago(1),
      agent: 'claude', sessionId: 'story-check-reply', plan: null, folder: 'work-check-reply',
      runs: [{ id: RUN, state: 'done', startedAt: ago(9), endedAt: ago(2), agent: 'claude', model: 'sonnet', unchecked: true }],
      activities: [
        { id: `${RUN}-ask`, runId: RUN, at: ago(9), type: 'prompt', body: 'Viết báo cáo về hợp đồng thuê nhà này.' },
        { id: `${RUN}-end`, runId: RUN, at: ago(2), type: 'response', body: REPLY },
      ],
    } satisfies AgentSession, ...s.agentSessions],
  }))
  return '/workbench/story-check-reply'
}

export const CheckReplyInVietnamese: Story = {
  ...page('/workbench', { setup }),
  name: 'A check that ended early answers a Vietnamese request in Vietnamese',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(REPLY, { selector: '.as-sess-scroll *' })).toBeVisible()
  },
}
