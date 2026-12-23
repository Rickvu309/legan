import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { placesTag, readPlaces } from '../lib/places/places.ts'
import { Choose, type ChooseEnv } from './Choose.tsx'

const TASK = 'https://task.legan.app'
const FACTORY = 'https://factory.legan.app'
const answer = (data: unknown) => ({ ok: true as const, status: 200, data })
const NETWORK = { ok: false as const, status: 0 as const, code: 'network' as const }
const signedIn = answer({ account: { id: 'acct_1' }, workspace: { slug: 'kestrel-co', name: 'Kestrel Co' } })

const env = (changes: Partial<ChooseEnv> = {}): ChooseEnv => ({
  session: async () => signedIn, factory: async () => answer({ enabled: true }), slug: () => 'kestrel-co', show: fn(), leave: fn(), ...changes,
})

const meta = {
  title: 'Pages/Access/Choose an app',
  id: 'pages-choose',
  component: Choose,
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen' },
  args: { env: env() },
  beforeEach: () => {
    document.head.insertAdjacentHTML('beforeend', placesTag({ factory: FACTORY, task: TASK }))
    const tag = document.head.lastElementChild!
    return () => {
      tag.remove()
      readPlaces()
    }
  },
} satisfies Meta<typeof Choose>

export default meta

type Story = StoryObj<typeof meta>

const links = async (root: HTMLElement) => {
  const c = within(root)
  await expect(await c.findByRole('heading', { name: 'Kestrel Co' })).toBeVisible()
  await expect(c.getByRole('link', { name: /^Task/ })).toHaveAttribute('href', TASK + '/kestrel-co')
  await expect(c.getByRole('link', { name: 'Log out' })).toHaveAttribute('href', '/logout')
  return c
}

export const Both: Story = {
  play: async ({ canvasElement, args }) => {
    const c = await links(canvasElement)
    await expect(c.getByRole('link', { name: /^Factory/ })).toHaveAttribute('href', FACTORY + '/kestrel-co/factory')
    await expect(args.env!.show).not.toHaveBeenCalled()
  },
}

export const FactoryOff: Story = {
  args: { env: env({ factory: async () => answer({ enabled: false }) }) },
  play: async ({ canvasElement }) => {
    const c = await links(canvasElement)
    await expect(await c.findByRole('link', { name: 'Turn it on in Settings' })).toHaveAttribute('href', TASK + '/kestrel-co/settings/factory')
    await expect(c.queryByRole('link', { name: /^Factory/ })).toBeNull()
  },
}

export const FactoryUnknown: Story = { ...Both, args: { env: env({ factory: async () => NETWORK }) } }

export const FactorySlow: Story = { ...Both, args: { env: env({ factory: () => new Promise(() => {}) }) } }

export const AnotherName: Story = {
  args: { env: env({ slug: () => 'someone-else' }) },
  play: async ({ canvasElement, args }) => {
    await links(canvasElement)
    await expect(args.env!.show).toHaveBeenCalledWith('/kestrel-co')
  },
}

export const SignedOut: Story = {
  args: { env: env({ session: async () => ({ ok: false, status: 401, code: 'unauthenticated', retryAfter: 0, message: '', suggestion: null }) }) },
  play: async ({ args }) => {
    await waitFor(() => expect(args.env!.leave).toHaveBeenCalledWith('/login?next=%2Fkestrel-co'))
  },
}

const session = fn(async () => signedIn as Awaited<ReturnType<ChooseEnv['session']>>)

export const Unreachable: Story = {
  args: { env: env({ session }) },
  beforeEach: () => { session.mockClear().mockImplementationOnce(async () => NETWORK) },
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Try again' }))
    await links(canvasElement)
  },
}
