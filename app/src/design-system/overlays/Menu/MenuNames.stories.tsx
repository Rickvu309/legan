import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { Button } from '../../components/actions/Button/Button.tsx'
import { usePopover } from '../Popover/Popover.tsx'
import { Menu, type MenuItem, type MenuProps } from './Menu.tsx'

const START = 'Biên bản nghiệm thu thang máy tòa nhà phía Bắc'
const TWO_LINES = [`${START}, bản đã ký.docx`, `${START}, bản đã sửa.docx`]
const TOO_LONG = `${START}, kèm phụ lục khối lượng, biên bản họp Hội đồng thành viên và ảnh hiện trường của cả ba chi nhánh, bản cuối cùng đã ký và đóng dấu gửi khách hàng ngày 24 tháng 12.docx`
const NO_BREAK = 'BienBanNghiemThuThangMayToaNhaPhiaBacBanCuoiCungDaKy.docx'

const FILES: MenuItem[] = [
  ...TWO_LINES.map((label, i) => ({ id: `two-${i}`, label, icon: 'file' })),
  { id: 'long', label: TOO_LONG, icon: 'file', trail: 'Couldn’t read' },
  { id: 'word', label: NO_BREAK, icon: 'file' },
  { id: 'short', label: 'Agenda.pdf', icon: 'file' },
]
const MIXED: MenuItem[] = [
  { id: 'open', label: `Open ${TWO_LINES[0]}`, icon: 'file', shortcut: 'Mod ⇧ O' },
  { id: 'copy', label: 'Copy link', icon: 'copy', shortcut: 'Mod C' },
  { separator: true },
  { id: 'checked', label: TWO_LINES[0]!, icon: 'file', checked: true, keepOpen: true },
  { id: 'open-check', label: TWO_LINES[1]!, icon: 'file', checked: false, keepOpen: true },
  { id: 'more', label: `Move ${TWO_LINES[1]}`, icon: 'arrowRight', submenu: [{ id: 'team', label: 'Advisory' }] },
]

interface NamesArgs extends Partial<MenuProps> {
  onSelect: (id: string) => void
}

function NamesMenu({ onSelect, items, ...args }: NamesArgs) {
  const [picked, setPicked] = useState('')
  const p = usePopover()
  const rows = (items as MenuItem[]).map(item => ({ ...item, onSelect: () => { setPicked(item.id ?? ''); onSelect(item.id ?? '') } }))
  return (
    <div style={{ padding: 8 }}>
      <Button ref={p.ref} aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>Files</Button> <span role="status">{picked}</span>
      {p.open && <Menu {...args} anchor={p.anchor} onClose={p.close} align="start" label="Files" items={rows} />}
    </div>
  )
}

const meta = {
  title: 'Molecules/Overlays/Menu',
  id: 'overlays-menu-names',
  component: Menu,
  args: { width: 280, items: FILES, onSelect: fn() },
  render: args => <NamesMenu {...args} />,
  parameters: { controls: { disable: true }, docs: { description: { component: 'A name too long for one line takes a second one. A name too long for two shows whole in a tooltip, on hover, by keyboard and on a long press.' } } },
} satisfies Meta<NamesArgs>

export default meta

type Story = StoryObj<typeof meta>

const open = async (canvasElement: HTMLElement) => {
  await document.fonts.ready
  await userEvent.click(within(canvasElement).getByRole('button', { name: 'Files' }))
  return screen.findByRole('menu', { name: 'Files' })
}
const labelOf = (row: Element) => row.querySelector<HTMLElement>('.menu-item-label')!
const isWhole = (row: Element) => labelOf(row).scrollHeight - labelOf(row).clientHeight <= 1 && labelOf(row).scrollWidth <= labelOf(row).clientWidth
const rowsOf = (menu: HTMLElement) => [...menu.querySelectorAll<HTMLElement>('.menu-item')]

async function namesRead(menu: HTMLElement, height = 32) {
  const edge = menu.getBoundingClientRect()
  for (const row of rowsOf(menu)) {
    const name = labelOf(row).textContent, box = row.getBoundingClientRect(), trail = row.querySelector('.trail')!
    if (name !== TOO_LONG) await expect(isWhole(row), `${name} is whole`).toBe(true)
    await expect(labelOf(row).offsetHeight, `${name} takes two lines at most`).toBeLessThanOrEqual(33)
    if (name.length < 20) await expect(row.offsetHeight, `${name} keeps its height`).toBe(height)
    await expect(box.right, `${name} stays in the menu`).toBeLessThanOrEqual(edge.right)
    await expect(trail.scrollWidth, `what follows ${name} is whole`).toBeLessThanOrEqual(trail.clientWidth)
  }
}

export const LongNames: Story = {
  name: 'Long names take a second line',
  play: async ({ canvasElement, args }) => {
    const menu = await open(canvasElement)
    await namesRead(menu)
    await userEvent.click(within(menu).getByRole('menuitem', { name: TWO_LINES[1]! }))
    await expect(args.onSelect).toHaveBeenCalledWith('two-1')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    await namesRead(await open(canvasElement))
  },
}

export const LongNamesWithKeysAndChecks: Story = {
  name: 'Long names beside shortcuts and checks',
  args: { items: MIXED },
  play: async ({ canvasElement }) => namesRead(await open(canvasElement)),
}

export const LongNamesInSearch: Story = {
  name: 'Long names in a menu with search and checkboxes',
  args: { items: MIXED.filter(item => item.checked != null), search: true, checkboxes: true },
  play: async ({ canvasElement }) => {
    const menu = await open(canvasElement)
    await namesRead(menu)
    await userEvent.keyboard('đã sửa')
    await waitFor(() => expect(rowsOf(menu)).toHaveLength(1))
    await namesRead(menu)
  },
}

export const CutNameByKeyboard: Story = {
  name: 'A name too long for two lines shows whole by keyboard',
  play: async ({ canvasElement }) => {
    const menu = await open(canvasElement)
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    await new Promise(done => setTimeout(done, 700))
    await expect(screen.queryByRole('tooltip'), 'a name shown whole has no tooltip').toBeNull()
    await userEvent.keyboard('{ArrowDown}')
    const tip = await screen.findByRole('tooltip')
    await expect(tip).toHaveTextContent(TOO_LONG)
    const row = within(menu).getByRole('menuitem', { name: new RegExp('^' + TOO_LONG.slice(0, 60)) })
    const over = tip.getBoundingClientRect(), under = row.getBoundingClientRect()
    await expect(over.bottom <= under.top || over.top >= under.bottom || over.right <= under.left || over.left >= under.right, 'the tooltip leaves its row free').toBe(true)
    await userEvent.keyboard('{ArrowDown}')
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    await userEvent.keyboard('{ArrowUp}')
    await screen.findByRole('tooltip')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu'), 'one Escape closes the menu').toBeNull())
    await expect(screen.queryByRole('tooltip')).toBeNull()
  },
}

export const CutNameOnHover: Story = {
  name: 'A name too long for two lines shows whole on hover',
  play: async ({ canvasElement }) => {
    const menu = await open(canvasElement)
    for (const next of [2, 4, 2]) {
      await userEvent.hover(rowsOf(menu)[next]!)
      if (next === 2) {
        const tip = await screen.findByRole('tooltip')
        await expect(tip).toHaveTextContent(TOO_LONG)
        const over = tip.getBoundingClientRect(), card = menu.closest('.popover')!.getBoundingClientRect()
        await expect(over.left >= card.right || over.right <= card.left, 'the tooltip covers no other name').toBe(true)
      } else await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    }
  },
}

export const LongNamesPhone: Story = {
  name: 'Long names at 320px, by touch',
  render: () => <iframe title="Files at 320px" src="iframe.html?id=overlays-menu-names--playground&viewMode=story" style={{ display: 'block', width: 320, height: 640, border: 0 }} />,
  play: async ({ canvasElement }) => {
    const frame = within(canvasElement).getByTitle<HTMLIFrameElement>('Files at 320px')
    const doc = await waitFor(() => {
      const found = frame.contentDocument!
      expect(found.querySelector('button[aria-haspopup=menu]')).not.toBeNull()
      return found
    }, { timeout: 20_000 })
    await doc.fonts.ready
    const page = within(doc.body), win = doc.defaultView as Window & typeof globalThis
    page.getByRole('button', { name: 'Files' }).click()
    const menu = await page.findByRole('menu', { name: 'Files' })
    const card = menu.closest('.popover')!.getBoundingClientRect()
    await expect(card.left).toBeGreaterThanOrEqual(8)
    await expect(card.right).toBeLessThanOrEqual(312)
    await namesRead(menu, rowsOf(menu)[4]!.offsetHeight)
    const row = rowsOf(menu)[2]!, at = row.getBoundingClientRect()
    const touch = (type: string) => row.dispatchEvent(new win.PointerEvent(type, { bubbles: true, pointerType: 'touch', isPrimary: true, clientX: at.left + 40, clientY: at.top + 10 }))
    touch('pointerdown')
    const tip = await page.findByRole('tooltip')
    await expect(tip).toHaveTextContent(TOO_LONG)
    await expect(tip.getBoundingClientRect().right).toBeLessThanOrEqual(312)
    touch('pointerup')
    row.click()
    await expect(page.getByRole('status'), 'a long press chooses nothing').toHaveTextContent('')
    await expect(page.getByRole('menu', { name: 'Files' })).toBeVisible()
  },
}
export const Playground: Story = { name: 'Files with long names' }
