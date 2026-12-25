import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import type { WorkFits } from '../../../../../shared/index.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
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
