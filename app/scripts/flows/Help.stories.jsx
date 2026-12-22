import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { page } from '../../src/pages/StoryPage.tsx'

export default { title: 'Checks/Help', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

const HELP = ['Docs', 'Contact us…', 'Keyboard shortcuts']

const onlyHelp = async list => {
  const names = [...list.querySelectorAll('.menu-item-label, .cmdm-label')].map(label => label.textContent.trim())
  await expect(names.length).toBeGreaterThan(0)
  for (const name of names) await expect(HELP).toContain(name)
}

export const RailHelpHoldsHelpOnly = {
  ...page('/workspace'),
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Help' }))
    const menu = await screen.findByRole('menu')
    await waitFor(() => expect(menu).toBeVisible())
    await onlyHelp(menu)
    const open = window.open
    const opened = []
    window.open = url => { opened.push(url); return null }
    try {
      await userEvent.click(within(menu).getByRole('menuitem', { name: 'Docs' }))
    } finally {
      window.open = open
    }
    await expect(opened).toEqual(['https://docs.legan.app'])
  },
}

export const HelpCommandHoldsHelpOnly = {
  ...page('/workspace'),
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('button', { name: 'Help' })
    await userEvent.keyboard('?')
    const list = await screen.findByRole('listbox')
    await waitFor(() => expect(list).toBeVisible())
    await onlyHelp(list)
  },
}
