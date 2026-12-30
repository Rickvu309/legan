import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { textLeft } from '../lib/remote/leftText.ts'
import { Unsent, type UnsentEnv } from './Unsent.tsx'

const ME = 'acct_1'
const MINE = 'legan.drafts.' + ME
const THEIRS = 'legan.drafts.acct_2'
const HOST = 'task.legan.app'
const SIGN_IN = '/login?next=%2Fapp%2Funsent'
const signedIn = { ok: true as const, status: 200, data: { account: { id: ME, email: 'linh@kestrel.example' }, workspace: { slug: 'kestrel-co', name: 'Kestrel Co' } } }
const signedOut = { ok: false as const, status: 401, code: 'unauthenticated', retryAfter: 0, message: '', suggestion: null }
const NETWORK = { ok: false as const, status: 0 as const, code: 'network' as const }

const env = (changes: Partial<UnsentEnv> = {}): UnsentEnv => ({
  session: async () => signedIn, left: account => textLeft(localStorage, account), copy: fn(async () => {}), signIn: () => SIGN_IN, again: () => false, host: () => HOST, ...changes,
})

const LONG = 'The review found three places where the numbers do not agree.\n\n1. The table on page 2 says 14, the text says 41.\n2. The total leaves out March.\n3. The source for the last chart is missing.'
const saved = {
  [MINE]: {
    issueDrafts: { ENG: { team: 'ENG', status: 'todo', priority: 'none', title: 'Check the March numbers', description: LONG, links: [], subs: [] } },
    composerDrafts: { 'comment:ENG-12': 'I can take this one tomorrow.', 'factory:comment:requirement:r1': 'This needs a limit.', 'activity:comment:project:p1': 'The new prices start in June.', 'activity:update:initiative:i1': JSON.stringify({ version: 2, by: null, author: null, health: 'On track', lines: ['Two of three offices have moved.'], links: [] }) },
  },
  [`legan.drafts.documents.${ME}.1-2-3`]: { doc_1: { requestId: 'r', baseRev: 1, content: { title: 'Plan for January', body: [{ id: 'b1', type: 'h', text: 'Goal' }, { id: 'b2', type: 'p', text: 'One address for every app.' }] } } },
  [`legan.drafts.changes.${ME}.1-2-3`]: { format: 1, changes: [{ id: 'c1', turn: 1, at: 1, op: 'patch', collection: 'issues', record: 'ENG-9', data: { title: 'Send the report on Friday' }, from: {} }] },
  [THEIRS]: { composerDrafts: { 'comment:ENG-1': 'Words of someone else' } },
}
const NAMES = ['New issue', 'Comment on ENG-12', 'Comment in the Factory', 'Comment on a project', 'Update on an initiative', 'Document', 'Change to ENG-9']
const everything = () => Object.entries(localStorage).sort().join('\n')

const meta = {
  title: 'Pages/Access/Text left here',
  id: 'pages-unsent',
  component: Unsent,
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen' },
  args: { env: env() },
  beforeEach: () => {
    for (const [key, value] of Object.entries(saved)) localStorage.setItem(key, JSON.stringify(value))
    return () => { for (const key of Object.keys(saved)) localStorage.removeItem(key) }
  },
} satisfies Meta<typeof Unsent>

export default meta

type Story = StoryObj<typeof meta>

const dark = { globals: { theme: 'dark' } }
const noText = async (root: HTMLElement) => {
  await expect(within(root).queryByRole('list')).toBeNull()
  for (const words of ['March', 'tomorrow', 'someone else', 'limit', 'June', 'offices', 'January', 'Friday']) await expect(document.body.textContent).not.toContain(words)
}

export const WithText: Story = {
  play: async ({ canvasElement, args }) => {
    const before = everything()
    const c = within(canvasElement)
    const list = await c.findByRole('list', { name: 'Text left here' })
    await expect(within(list).getAllByRole('heading').map(heading => heading.textContent)).toEqual(NAMES)
    await expect(list.textContent).toContain(LONG)
    await expect(document.body.textContent).not.toContain('someone else')
    await expect(c.getByText('Logged in as linh@kestrel.example')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Copy Comment on ENG-12' }))
    await expect(await c.findByRole('button', { name: 'Copied Comment on ENG-12' })).toHaveFocus()
    await expect(args.env!.copy).toHaveBeenLastCalledWith('I can take this one tomorrow.')
    await expect(c.getAllByRole('button', { name: /^Copy / })).toHaveLength(NAMES.length - 1)
    await expect(everything()).toBe(before)
  },
}
export const WithTextDark: Story = { ...WithText, ...dark, name: 'With text, dark' }

export const CopyRefused: Story = {
  args: { env: env({ copy: async () => { throw new Error('denied') } }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Copy New issue' }))
    await expect(await c.findByText('Couldn’t copy. Select the text instead.')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Copy New issue' })).toHaveFocus()
  },
}

export const NoText: Story = {
  beforeEach: () => localStorage.removeItem(MINE),
  args: { env: env({ left: () => [] }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(`Nothing you typed at ${HOST} is waiting in this browser.`)).toBeVisible()
    await noText(canvasElement)
  },
}

export const AnotherAccount: Story = {
  args: { env: env({ session: async () => ({ ...signedIn, data: { ...signedIn.data, account: { id: 'acct_3', email: 'minh@kestrel.example' } } }) }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Logged in as minh@kestrel.example')).toBeVisible()
    await noText(canvasElement)
  },
}

export const SignedOut: Story = {
  args: { env: env({ session: async () => signedOut, left: fn(() => []) }) },
  play: async ({ canvasElement, args }) => {
    const link = await within(canvasElement).findByRole('link', { name: 'Log in' })
    await expect(link).toHaveAttribute('href', SIGN_IN)
    await expect(args.env!.left).not.toHaveBeenCalled()
    await noText(canvasElement)
  },
}
export const SignedOutDark: Story = { ...SignedOut, ...dark, name: 'Signed out, dark' }

export const LogInFailed: Story = {
  args: { env: env({ session: async () => signedOut, again: () => true, left: fn(() => []) }) },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('alert')).toHaveTextContent('We couldn’t log you in. Text you typed here is still in this browser.')
    await expect(c.getByRole('link', { name: 'Try again' })).toHaveAttribute('href', SIGN_IN)
    await expect(document.body.textContent).not.toContain('Nothing you typed')
    await expect(args.env!.left).not.toHaveBeenCalled()
    await noText(canvasElement)
  },
}

export const LoggedInAfterAll: Story = {
  args: { env: env({ again: () => true }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('list', { name: 'Text left here' })).toBeVisible()
    await expect(c.queryByRole('alert')).toBeNull()
  },
}

const session = fn(async () => signedIn as Awaited<ReturnType<UnsentEnv['session']>>)

export const LoggedOutMeanwhile: Story = {
  args: { env: env({ session }) },
  beforeEach: () => { session.mockReset().mockImplementationOnce(async () => signedIn).mockImplementation(async () => signedOut) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('list', { name: 'Text left here' })
    document.dispatchEvent(new Event('visibilitychange'))
    await c.findByRole('link', { name: 'Log in' })
    await noText(canvasElement)
  },
}

export const SecondLookFails: Story = {
  args: { env: env({ session }) },
  beforeEach: () => { session.mockReset().mockImplementationOnce(async () => signedIn).mockImplementation(async () => NETWORK) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('list', { name: 'Text left here' })
    document.dispatchEvent(new Event('visibilitychange'))
    await waitFor(() => expect(session).toHaveBeenCalledTimes(2))
    await new Promise(resolve => { setTimeout(resolve, 100) })
    await expect(c.getByRole('list', { name: 'Text left here' })).toBeVisible()
    await expect(c.queryByRole('alert')).toBeNull()
  },
}

export const TryAgain: Story = {
  args: { env: env({ session }) },
  beforeEach: () => { session.mockReset().mockImplementationOnce(async () => NETWORK).mockImplementation(async () => signedIn) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('alert')).toHaveTextContent('We couldn’t load your text. It’s still in this browser.')
    await noText(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(c.getByRole('list', { name: 'Text left here' })).toBeVisible())
  },
}

export const Waiting: Story = {
  args: { env: env({ session: () => new Promise(() => {}) }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Checking your session…')).toBeVisible()
    await noText(canvasElement)
  },
}
