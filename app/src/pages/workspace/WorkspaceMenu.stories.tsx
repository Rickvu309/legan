import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { placesTag, productOf, readPlaces } from '../../lib/places/places.ts'
import { page, pageParameters } from '../StoryPage.tsx'

const SITE = 'https://site.example.com'

const servedAs = (product: string) => () => {
  const other = (key: string) => (key === product ? location.origin : `https://${key}.example.com`)
  document.head.insertAdjacentHTML('beforeend', `<meta name="legan-other-address" content="${SITE} ${other('elsewhere')}">${placesTag({ task: other('task'), factory: other('factory') })}`)
  const tags = [...document.head.children].slice(-2)
  readPlaces()
  return () => {
    for (const tag of tags) tag.remove()
    readPlaces()
  }
}

const openMenu = async (root: HTMLElement, name: RegExp) => {
  await userEvent.click(await within(root).findByRole('button', { name }))
  return within(await screen.findByRole('menu'))
}

const fits = (item: HTMLElement) => expect(item.scrollWidth, 'nothing is cut off').toBeLessThanOrEqual(item.clientWidth)

const meta = {
  title: 'Pages/Workspace/Workspace menu',
  id: 'pages-workspace-menu',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const InTask: Story = {
  ...page('/workspace', { beforeEach: servedAs('task') }),
  name: 'The first entry leads to the page to choose a product',
  play: async ({ canvasElement }) => {
    const menu = await openMenu(canvasElement, /Workspace menu/)
    const first = menu.getAllByRole('menuitem')[0]!
    await waitFor(() => expect(first).toBeVisible())
    await expect(first).toHaveTextContent('Switch product' + productOf('/workspace')!.name)
    await expect(document.title).toBe('Legan Office')
    await fits(first)
  },
}

export const InFactory: Story = {
  ...page('/factory/invoices', { beforeEach: servedAs('factory') }),
  name: 'In the Factory, the account at the bottom opens the same menu',
  play: async ({ canvasElement }) => {
    const menu = await openMenu(canvasElement, /^Account: /)
    const first = menu.getAllByRole('menuitem')[0]!
    await waitFor(() => expect(first).toBeVisible())
    await expect(first).toHaveTextContent('Switch product' + productOf('/factory')!.name)
    await expect(document.title).toBe('Legan Factory')
    await fits(first)
  },
}

export const OneAddress: Story = {
  ...page('/workspace'),
  name: 'Where everything is at one address, there is no page to choose and no entry for it',
  play: async ({ canvasElement }) => {
    const menu = await openMenu(canvasElement, /Workspace menu/)
    await waitFor(() => expect(menu.getByRole('menuitem', { name: /^Preferences/ })).toBeVisible())
    await expect(menu.queryByRole('menuitem', { name: /Switch product/ })).toBeNull()
  },
}
