import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import type { AgentRun, WorkDelivery } from '../../../../../shared/index.ts'
import { getState, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { factoryApi } from '../api.ts'
import { ORDER, TARGET, answersAtOnce, at, attempt, review, show } from '../attempts/samples.ts'

const meta = {
  title: 'Pages/Factory delivery, worst case',
  id: 'pages-factory-delivery-worst-case',
  tags: ['!autodocs'],
  parameters: pageParameters,
  beforeEach: () => answersAtOnce,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const NAME = 'MAY_TRAM_PHONG_KE_TOAN_CHI_NHANH_THANH_PHO_HO_CHI_MINH'
const CHECK = 'run-check'

function delivered() {
  const built = attempt(1, 'done', { review: 'rvw-1', target: { ...TARGET, machineName: NAME, accountMachineName: NAME } })
  show({ stage: 'delivered', attempts: [built], reviews: [review(1, 'accepted')], computers: { name: NAME, status: 'offline' }, order: { acceptedAttempt: built.id, latestDelivery: 'dlv-1' } })
  const { repository } = built.evidence!
  const head = built.evidence!.head!
  const branch = built.evidence!.branch!
  const delivery: WorkDelivery = {
    id: 'dlv-1', order: ORDER, attempt: built.id, n: 1, run: 'run-d', state: 'delivered', repository, branch, head, error: null, reason: null, startedAt: at(3), endedAt: at(3, 1),
    pullRequest: { url: `https://${repository}/pull/128`, number: 128, title: `WO-1 ${built.title}`, branch, head, state: 'open', seenAt: at(3, 1) },
  }
  update({ workDeliveries: [delivery] })
}

function checkWaits() {
  const calls = factoryApi()
  const before = calls.refreshDelivery
  calls.refreshDelivery = async () => {
    const run = { ...getState().agentRuns![0]!, id: CHECK, state: 'queued', queuedCause: 'chosen_offline', claimedAt: null, endedAt: null } satisfies AgentRun
    update(s => ({ agentRuns: [...s.agentRuns!, run] }))
    return CHECK
  }
  return () => { calls.refreshDelivery = before }
}

export const CheckWaits: Story = {
  ...page('/work-order/WO-1', { setup: delivered, beforeEach: checkWaits }),
  name: 'Check GitHub waits for an offline computer whose name has no place to break',
  play: async ({ canvasElement }) => {
    const card = within(await within(canvasElement).findByRole('region', { name: 'Pull request' }))
    await userEvent.click(card.getByRole('button', { name: 'Check GitHub' }))
    await expect(await card.findByText(new RegExp(`^${NAME} is offline\\. This is from `))).toBeVisible()
  },
}

const narrow = (width: number): Story => ({
  ...inFrame('pages-factory-delivery-worst-case--check-waits', width, `Check GitHub waits at ${width} px`),
  name: `Check GitHub waits at ${width} px`,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-delivery-worst-case--check-waits', found => found.querySelector('.dlv-trouble:not(:empty)'))
    for (const part of doc.querySelector('.dlv-check')!.children) {
      const { left, right } = part.getBoundingClientRect()
      await expect(left, `${part.textContent} starts on screen`).toBeGreaterThanOrEqual(0)
      await expect(right, `${part.textContent} ends on screen`).toBeLessThanOrEqual(width)
      await expect(part.scrollWidth, `${part.textContent} is whole`).toBeLessThanOrEqual(part.clientWidth)
    }
  },
})

export const CheckWaitsAt320 = narrow(320)
export const CheckWaitsAt390 = narrow(390)
