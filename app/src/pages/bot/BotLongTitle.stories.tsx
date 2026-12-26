import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { expect, waitFor } from 'storybook/test'
import { OverlayHost } from '../../design-system/index.ts'
import { atClock } from '../../design-system/testing/clock.ts'
import { navigate } from '../../lib/router.ts'
import { reset, update } from '../../lib/store.ts'
import { HomeSidebar, WorkspaceFrame } from '../../shell/Shell.tsx'
import { pageParameters } from '../StoryPage.tsx'
import { Bot } from './Bot.tsx'
import { entry, issueOf, need, NOW, scripted, sessionOf, talk } from './testing/day.ts'

export default {
  title: 'Pages/Bot with a long title',
  id: 'pages-bot-long-title',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const VIETNAMESE = 'Ữ Ẫ Ặ: soạn nghị quyết về hạn ngạch gạo cho mọi chi nhánh, kèm danh sách kho, giờ mở cửa, đường đi từ nhà ga và số điện thoại của người quản lý, rồi gửi Ổn duyệt trước thứ Tư'

function BotDay() {
  const [source] = useState(() => {
    const work = [{ id: 'EVT-130', title: VIETNAMESE, state: 'Needs you' as const }]
    reset()
    update(s => ({ session: { ...s.session, signedIn: true }, issues: [...work.map(issueOf), ...s.issues], agentSessions: work.map(sessionOf) }))
    navigate('/bot', { replace: true })
    return scripted({
      entries: [...talk(6), entry({ at: new Date(2026, 4, 21, 10, 32), kind: 'notice', subkind: 'needs_you', itemId: 'EVT-130', text: 'Which time should I put in the invite?' })],
      work: [need('EVT-130', VIETNAMESE, 'waiting')],
    })
  })
  return <OverlayHost><WorkspaceFrame area="home" sidebar={<HomeSidebar />}><Bot source={source} /></WorkspaceFrame></OverlayHost>
}

export const Vietnamese: Story = {
  render: () => <BotDay />,
  beforeEach: atClock(NOW.toISOString()),
  name: 'A long Vietnamese title in the Bot conversation',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelectorAll('.as-msg')).toHaveLength(7), { timeout: 8000 })
    await expect(canvasElement.querySelector('.bot-work-title')).toHaveTextContent(VIETNAMESE)
  },
}
