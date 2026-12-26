import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import type { OrderFits, WorkDelivery, WorkFits, WorkOrder } from '../../../../../shared/index.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { update } from '../../../lib/store.ts'
import { standIn } from '../api.ts'
import { at, attempt, showReview, textOnly } from './fixtures.ts'

export default { title: 'Pages/Factory conflicts', id: 'pages-factory-conflicts', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

type Story = StoryObj

const COMMIT = '1a2b3c4d5e6f7a8b9c0d1a2b3c4d5e6f7a8b9c0d'
const compared = { branch: 'main', commit: COMMIT, at: at('01:25') }
const show = (fits: WorkFits, repository?: string) => () => showReview({ attempts: [attempt(1, { evidence: textOnly({ fits }), ...(repository && { repository }) })] })
const story = (fits: WorkFits, repository?: string) => page('/work-order/WO-7/review', { setup: show(fits, repository), beforeEach: () => void Object.assign(standIn, { reachable: true, waitMs: 0 }) })
const answer = async (canvasElement: HTMLElement) => within(canvasElement).findByRole('group', { name: 'Conflicts with the default branch' })

export const None: Story = {
  ...story({ answer: 'yes', ...compared }),
  name: 'No conflicting lines',
  play: async ({ canvasElement }) => {
    const said = await answer(canvasElement)
    await expect(said).toHaveTextContent('Git finds no conflicting lines with main.')
    await expect(said).toHaveTextContent('Changes in different files can still affect each other.')
    await expect(said).toHaveTextContent('with 1a2b3c4.')
    await expect(within(canvasElement).getByRole('button', { name: 'Accept' })).toBeEnabled()
  },
}

export const Some: Story = {
  ...story({ answer: 'no', ...compared, files: ['server/jobs/invoiceReminders.ts', 'server/mail/nhắc-hạn-thanh-toán.ts'] }),
  name: 'Two files conflict',
  play: async ({ canvasElement }) => {
    const said = await answer(canvasElement)
    await expect(within(said).getAllByRole('listitem').map(item => item.textContent)).toEqual(['server/jobs/invoiceReminders.ts', 'server/mail/nhắc-hạn-thanh-toán.ts'])
    await expect(said).toHaveTextContent('You can solve this in the pull request.')
    await expect(within(canvasElement).getByRole('button', { name: 'Accept' })).toBeEnabled()
  },
}

export const SomeDark: Story = { ...Some, name: 'Two files conflict, dark', globals: { theme: 'dark' } }

export const OddNames: Story = {
  ...story({ answer: 'no', ...compared, branch: 'main\u202Efdp', files: ['a\nReady to merge', 'invoice\u202Est.exe', '<b>bold</b>', `${'server/'.repeat(20)}…${'reminder-'.repeat(12)}.ts`], more: 1204 }, 'git.example.com/kestrel/client-portal'),
  name: 'Names that try to read as something else',
  play: async ({ canvasElement }) => {
    const said = await answer(canvasElement)
    const [first, second, third, , last] = within(said).getAllByRole('listitem').map(item => item.textContent)
    await expect([first, second, third, last]).toEqual(['a\\x0AReady to merge', 'invoice\\u202Est.exe', '<b>bold</b>', 'and 1,204 more'])
    await expect(said).toHaveTextContent('These files conflict with main\\u202Efdp:')
    await expect(said).toHaveTextContent('You can solve this when you merge the branch of this build.')
    await expect(said.scrollWidth).toBeLessThanOrEqual(said.clientWidth)
  },
}

export const OddNamesAt390: Story = {
  ...inFrame('pages-factory-conflicts--odd-names', 390, 'Odd names on a phone'),
  name: 'Long names on a phone, 390 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-conflicts--odd-names', found => found.querySelector('.fac-rv-fits'))
    const said = await answer(doc.body)
    await expect(said.scrollWidth).toBeLessThanOrEqual(said.clientWidth)
    await expect(doc.documentElement.scrollWidth, 'the page never scrolls sideways').toBeLessThanOrEqual(390)
  },
}

const merged = (n: number, time: string): { order: WorkOrder; delivery: WorkDelivery } => {
  const [order, id, repository, branch, head] = [`wor-merged-${n}`, `att-merged-${n}`, 'github.com/kestrel/client-portal', `legan/wo-${n}-attempt-1`, `${n}`.repeat(40).slice(0, 40)]
  return {
    order: { id: order, key: `WO-${n}`, project: 'invoices', title: 'Send a receipt after each payment', body: [], outOfScope: '', criteria: [], ready: true, repository, target: null, pins: null, stage: 'delivered', attempts: 1, latestAttempt: id, acceptedAttempt: id, latestDelivery: `dlv-${n}`, createdAt: at('00:01'), updatedAt: at(time) },
    delivery: { id: `dlv-${n}`, order, attempt: id, n: 1, run: `run-${n}`, state: 'delivered', repository, branch, head, error: null, reason: null, startedAt: at('00:30'), endedAt: at('00:31'), pullRequest: { url: `https://${repository}/pull/${n}`, number: n, title: 'Send a receipt', branch, head, state: 'merged', seenAt: at(time) } },
  }
}

const afterMerges = (fits: WorkFits, merges: ReturnType<typeof merged>[]) => ({
  ...page('/work-order/WO-7/review', {
    setup: () => {
      update(s => ({ workOrders: (s.workOrders ?? []).filter(one => !merges.some(({ order }) => order.key === one.key)) }))
      const path = show(fits)()
      update(s => ({ workOrders: [...(s.workOrders ?? []), ...merges.map(one => one.order)], workDeliveries: merges.map(one => one.delivery) }))
      return path
    },
    beforeEach: () => void Object.assign(standIn, { reachable: true, waitMs: 0 }),
  }),
})

export const MergedSince: Story = {
  ...afterMerges({ answer: 'yes', ...compared }, [merged(912, '01:40'), merged(913, '01:10')]),
  name: 'Another result was merged after the comparison',
  play: async ({ canvasElement }) => {
    const said = await answer(canvasElement)
    await expect(said).toHaveTextContent('Legan saw WO-912 merged after this comparison, so it may be out of date.')
    await expect(within(canvasElement).getByRole('button', { name: 'Accept' })).toBeEnabled()
  },
}

export const MergedSinceAt390: Story = {
  ...inFrame('pages-factory-conflicts--many-merged-since', 390, 'Merged after the comparison, on a phone'),
  name: 'Merged after the comparison, on a phone, 390 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-conflicts--many-merged-since', found => found.querySelector('.fac-rv-fits'))
    const said = await answer(doc.body)
    await expect(said.scrollWidth).toBeLessThanOrEqual(said.clientWidth)
    await expect(doc.documentElement.scrollWidth, 'the page never scrolls sideways').toBeLessThanOrEqual(390)
  },
}

export const ManyMergedSince: Story = {
  ...afterMerges({ answer: 'no', ...compared, files: ['server/schedule.ts'] }, [merged(911, '01:41'), merged(912, '01:42'), merged(913, '01:43'), merged(914, '01:44')]),
  name: 'Four results were merged after the comparison',
  play: async ({ canvasElement }) => {
    await expect(await answer(canvasElement)).toHaveTextContent('Legan saw WO-914, WO-913, and 2 more merged after this comparison, so it may be out of date.')
  },
}

const again = (fits: Partial<OrderFits>) => ({
  ...page('/work-order/WO-7/review', {
    setup: () => {
      const built = attempt(1, { evidence: textOnly({ fits: { answer: 'yes', ...compared } }) })
      const path = showReview({ attempts: [built], order: { fits: { attempt: built.id, head: built.evidence?.head ?? '', main: null, ...fits } } })
      const { order, delivery } = merged(912, '01:40')
      update(s => ({ workOrders: [...(s.workOrders ?? []).filter(one => one.key !== order.key), order], workDeliveries: [delivery] }))
      return path
    },
    beforeEach: () => void Object.assign(standIn, { reachable: true, waitMs: 0 }),
  }),
})

export const WillCompareAgain: Story = {
  ...again({ old: { since: at('01:40'), merged: 'wor-merged-912' } }),
  name: 'A merge made the answer old',
  play: async ({ canvasElement }) => {
    const said = await answer(canvasElement)
    await expect(said).toHaveTextContent('Git finds no conflicting lines with main.')
    await expect(said).toHaveTextContent('WO-912 was merged after this comparison.')
    await expect(within(canvasElement).getByRole('button', { name: 'Accept' })).toBeEnabled()
  },
}

export const ComparedAgain: Story = {
  ...again({ main: { answer: 'no', branch: 'main', commit: '9f8e7d6c5b4a39281706f5e4d3c2b1a098765432', at: at('01:45'), files: ['server/schedule.ts'] } }),
  name: 'Compared again after a merge, one file conflicts',
  play: async ({ canvasElement }) => {
    const said = await answer(canvasElement)
    await expect(within(said).getAllByRole('listitem').map(item => item.textContent)).toEqual(['server/schedule.ts'])
    await expect(said).toHaveTextContent('with 9f8e7d6.')
    await expect(said).not.toHaveTextContent('WO-912')
    await expect(within(canvasElement).getByRole('button', { name: 'Accept' })).toBeEnabled()
  },
}

export const NotFetched: Story = {
  ...story({ answer: 'unknown', branch: 'main', why: 'not_fetched' }),
  name: 'Not known, the branch couldn’t be read',
  play: async ({ canvasElement }) => {
    const said = await answer(canvasElement)
    await expect(said).toHaveTextContent('Legan doesn’t know whether this conflicts with main. Studio Mac couldn’t get the newest commits of that branch.')
    await expect(said).not.toHaveTextContent('Compared')
  },
}

export const OldGit: Story = {
  ...story({ answer: 'unknown', ...compared, why: 'git_old' }),
  name: 'Not known, Git is too old',
  play: async ({ canvasElement }) => {
    const said = await answer(canvasElement)
    await expect(said).toHaveTextContent('Comparing needs Git 2.38 or newer on Studio Mac.')
    await expect(said).not.toHaveTextContent('Compared')
  },
}
