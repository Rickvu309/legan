import { useState, type ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { Icon } from '../../../icons/Icon.tsx'
import type { MenuItem } from '../../../overlays/Menu/Menu.tsx'
import { documentIcons } from './document-icons.ts'
import { Toolbar, ToolbarButton, ToolbarGroup, ToolbarSelect, type ToolbarSelectOption } from './Toolbar.tsx'

const dark = { globals: { theme: 'dark' } }

const STYLES: ToolbarSelectOption[] = [
  { value: 'text', label: 'Text' }, { value: 'h1', label: 'Heading 1' }, { value: 'h2', label: 'Heading 2' },
  { value: 'h3', label: 'Heading 3' }, { value: 'quote', label: 'Quote' },
]
const MODES: ToolbarSelectOption[] = [
  { value: 'edit', label: 'Editing', icon: 'pencil' }, { value: 'suggest', label: 'Suggesting', icon: 'chat' }, { value: 'read', label: 'Reading', icon: 'book' },
]
const TABLE: MenuItem[] = [
  { label: 'Insert table', icon: 'grid' }, { separator: true }, { label: 'Add row below' }, { label: 'Add column after' },
  { label: 'Move', submenu: [{ label: 'Row up' }, { label: 'Row down' }] },
]

function Formatting({ onPress, mode: first = 'edit' }: { onPress?: (name: string) => void, mode?: string }) {
  const [on, setOn] = useState<Record<string, boolean>>({ bullets: true })
  const [style, setStyle] = useState('h2')
  const [mode, setMode] = useState(first)
  const press = (name: string) => () => { setOn(now => ({ ...now, [name]: !now[name] })); onPress?.(name) }
  const pick = (name: string, set: (value: string) => void) => (value: string) => { set(value); onPress?.(`${name} ${value}`) }
  return (
    <Toolbar label="Formatting" end={<ToolbarSelect label="Mode" shrink value={mode} onChange={pick('mode', setMode)} options={MODES} />}>
      <ToolbarGroup label="History">
        <ToolbarButton icon="undo" label="Undo" keys="⌘Z" onClick={press('undo')} />
        <ToolbarButton icon="redo" label="Redo" keys="⌘⇧Z" disabled onClick={press('redo')} />
      </ToolbarGroup>
      <ToolbarGroup label="Text">
        <ToolbarButton icon="bold" label="Bold" keys="⌘B" pressed={!!on['bold']} onClick={press('bold')} />
        <ToolbarButton icon="italic" label="Italic" keys="⌘I" pressed={!!on['italic']} onClick={press('italic')} />
        <ToolbarButton icon="underline" label="Underline" keys="⌘U" pressed={!!on['underline']} onClick={press('underline')} />
        <ToolbarButton icon="strikethrough" label="Strikethrough" keys="⌘⇧X" pressed={!!on['strike']} onClick={press('strike')} />
        <ToolbarButton icon="highlighter" label="Highlight" keys="⌘⇧H" pressed={!!on['mark']} onClick={press('mark')} />
        <ToolbarButton icon="link" label="Link" keys="⌘K" onClick={press('link')} />
      </ToolbarGroup>
      <ToolbarGroup label="Style" keep>
        <ToolbarSelect label="Text style" value={style} onChange={pick('style', setStyle)} options={STYLES} width={116} />
      </ToolbarGroup>
      <ToolbarGroup label="Lists">
        <ToolbarButton icon="bullets" label="Bulleted list" keys="⌘⇧8" pressed={!!on['bullets']} onClick={press('bullets')} />
        <ToolbarButton icon="numbers" label="Numbered list" keys="⌘⇧7" pressed={!!on['numbers']} onClick={press('numbers')} />
        <ToolbarButton icon="checklist" label="Checklist" keys="⌘⇧9" pressed={!!on['checks']} onClick={press('checks')} />
      </ToolbarGroup>
      <ToolbarGroup label="Insert">
        <ToolbarButton icon="picture" label="Picture" onClick={press('picture')} />
        <ToolbarButton icon="code" label="Code block" onClick={press('code')} />
        <ToolbarButton icon="flow" label="Diagram" onClick={press('flow')} />
        <ToolbarButton icon="grid" label="Table" menu={TABLE.map(item => item.label === 'Add row below' ? { ...item, onSelect: () => onPress?.('row') } : item)} />
      </ToolbarGroup>
    </Toolbar>
  )
}

const Sheet = ({ width, children }: { width?: number, children: ReactNode }) =>
  <div data-testid="sheet" style={{ width: width ?? '100%', background: 'var(--panel)' }}>{children}</div>

const bar = () => screen.getByRole('toolbar')
const shown = (name: string | RegExp) => within(bar()).queryByRole('button', { name })
const fits = async () => {
  const edge = bar().getBoundingClientRect()
  for (const button of within(bar()).getAllByRole('button')) {
    const box = button.getBoundingClientRect()
    await expect(box.left).toBeGreaterThanOrEqual(edge.left)
    await expect(box.right).toBeLessThanOrEqual(edge.right)
  }
}
const resize = async (width: number) => {
  screen.getByTestId('sheet').style.width = width + 'px'
  await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
}

const meta = {
  title: 'Molecules/Actions/Toolbar',
  id: 'components-actions-toolbar',
  component: Toolbar,
  subcomponents: { ToolbarGroup, ToolbarButton, ToolbarSelect },
  args: {
    label: 'Formatting',
    children: <ToolbarGroup label="Text"><ToolbarButton icon="bold" label="Bold" keys="⌘B" pressed /><ToolbarButton icon="italic" label="Italic" keys="⌘I" /></ToolbarGroup>,
    end: <ToolbarSelect label="Mode" shrink value="edit" onChange={fn()} options={MODES} />,
  },
  argTypes: {
    label: { control: 'text', description: 'What the bar is for. Read out when focus enters it.' },
    children: { control: false, description: 'Toolbar groups. The last one folds into More tools first. A group with keep stays.' },
    end: { control: false, description: 'Controls that stay at the right edge. A select with shrink loses its label before any group folds.' },
  },
  parameters: { layout: 'fullscreen', docs: { description: { component: 'The one line of controls above a document. It fits any width by folding whole groups into a menu, takes one Tab stop, and leaves the text selection where it is.' } } },
} satisfies Meta<typeof Toolbar>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Document: Story = { render: () => <Formatting /> }

export const Narrow: Story = {
  render: () => <Sheet width={500}><Formatting /></Sheet>,
  play: async () => {
    await expect(shown('Bold')).toBeVisible()
    await expect(shown('Bulleted list')).toBeNull()
    await expect(shown('Picture')).toBeNull()
    await expect(shown('Mode: Editing')!.getBoundingClientRect().width).toBeLessThan(60)
    await fits()
  },
}

export const Folding: Story = {
  render: () => <Sheet width={900}><Formatting /></Sheet>,
  play: async () => {
    await resize(900)
    await expect(shown('More tools')).toBeNull()
    await expect(shown('Table')).toBeVisible()
    for (let width = 900; width >= 320; width -= 20) {
      await resize(width)
      if (shown('Table')) await expect(shown('Bulleted list')).toBeVisible()
      if (shown('Bulleted list')) await expect(shown('Bold')).toBeVisible()
      if (shown('Bold')) await expect(shown('Undo')).toBeVisible()
      await expect(shown(/^Text style/)).toBeVisible()
      await expect(!!shown('More tools')).toBe(!shown('Table'))
      await fits()
    }
    await resize(480)
    await userEvent.click(shown('More tools')!)
    const menu = within(await screen.findByRole('menu', { name: 'More tools' }))
    await expect(menu.getByRole('menuitemcheckbox', { name: /Bulleted list/ })).toBeChecked()
    await expect(menu.getByRole('menuitemcheckbox', { name: /Numbered list/ })).not.toBeChecked()
    await userEvent.click(menu.getByRole('menuitemcheckbox', { name: /Numbered list/ }))
    await userEvent.click(shown('More tools')!)
    await expect(within(await screen.findByRole('menu', { name: 'More tools' })).getByRole('menuitemcheckbox', { name: /Numbered list/ })).toBeChecked()
    await userEvent.keyboard('{Escape}')
    await resize(900)
    await expect(shown('More tools')).toBeNull()
    await expect(shown('Numbered list')).toHaveAttribute('aria-pressed', 'true')
  },
}

export const FoldedMenuWithTable: Story = {
  render: () => <Sheet width={270}><Formatting /></Sheet>,
  play: async () => {
    shown('More tools')!.focus()
    await userEvent.keyboard('{Enter}')
    const menu = within(await screen.findByRole('menu', { name: 'More tools' }))
    await expect(menu.getByRole('menuitem', { name: /Redo/ })).toHaveAttribute('aria-disabled', 'true')
    await expect(menu.getByRole('menuitem', { name: /Table/ })).toHaveAttribute('aria-haspopup', 'menu')
    await userEvent.keyboard('{End}{ArrowRight}')
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Insert table' })).toBeVisible())
  },
}

export const Keyboard: Story = {
  render: () => <Sheet width={900}><button type="button">Before</button><Formatting /><button type="button">After</button></Sheet>,
  play: async () => {
    screen.getByRole('button', { name: 'Before' }).focus()
    await userEvent.tab()
    await expect(shown('Undo')).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}')
    await expect(shown('Redo')).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}')
    await expect(shown('Bold')).toHaveFocus()
    await userEvent.keyboard('{End}')
    await expect(shown('Mode: Editing')).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}')
    await expect(shown('Undo')).toHaveFocus()
    await userEvent.keyboard('{ArrowLeft}{Home}{ArrowRight}{ArrowRight}')
    await userEvent.tab()
    await expect(screen.getByRole('button', { name: 'After' })).toHaveFocus()
    await userEvent.tab({ shift: true })
    await expect(shown('Bold')).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(shown('Bold')).toHaveFocus()
    await expect(shown('Bold')).toHaveAttribute('aria-pressed', 'true')

    shown(/^Text style/)!.focus()
    await userEvent.keyboard('{ArrowDown}')
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'Heading 2' })).toBeVisible())
    await userEvent.keyboard('{ArrowDown}{Enter}')
    await waitFor(() => expect(shown('Text style: Text')).toHaveFocus())

    shown('Checklist')!.focus()
    await resize(480)
    await expect(shown('More tools')).toHaveFocus()
    await resize(900)
    await expect(shown('Checklist')).toHaveFocus()
  },
}

function Page({ width, onPress }: { width?: number, onPress?: (name: string) => void }) {
  return (
    <Sheet width={width}>
      <Formatting onPress={onPress} />
      <div contentEditable suppressContentEditableWarning role="textbox" aria-label="Requirement" aria-multiline="true"
        style={{ font: 'var(--type-reading)', padding: 'var(--space-6)', outline: 'none', color: 'var(--body)' }}>
        A client can reopen an invoice for 14 days after it was paid.
      </div>
    </Sheet>
  )
}

export const KeepsTheSelection: Story = {
  args: { label: 'Formatting' },
  render: () => <Page width={900} onPress={pressed} />,
  play: async () => {
    pressed.mockClear()
    const page = screen.getByRole('textbox', { name: 'Requirement' })
    const selected = () => getSelection()!.toString()
    page.focus()
    getSelection()!.setBaseAndExtent(page.firstChild!, 13, page.firstChild!, 30)
    await expect(selected()).toBe('reopen an invoice')
    const still = async () => {
      await waitFor(() => expect(page).toHaveFocus())
      await expect(selected()).toBe('reopen an invoice')
    }
    await userEvent.click(shown('Bold')!)
    await still()
    await expect(shown('Bold')).toHaveAttribute('aria-pressed', 'true')

    await userEvent.click(shown(/^Text style/)!)
    await expect(selected()).toBe('reopen an invoice')
    pressed.mockImplementation(() => { focusedAtPress = document.activeElement })
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Heading 1' }))
    await expect(pressed).toHaveBeenLastCalledWith('style h1')
    await expect(focusedAtPress).toBe(page)
    await still()

    await userEvent.click(shown('Table')!)
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Add row below' }))
    await expect(pressed).toHaveBeenLastCalledWith('row')
    await still()

    await resize(400)
    await userEvent.click(shown('More tools')!)
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Picture' }))
    await expect(pressed).toHaveBeenLastCalledWith('picture')
    await still()
    await userEvent.click(shown('More tools')!)
    await screen.findByRole('menu', { name: 'More tools' })
    await userEvent.keyboard('{Escape}')
    await still()
  },
}
const pressed = fn()
let focusedAtPress: Element | null = null

function ListTools() {
  const [kind, setKind] = useState('')
  return (
    <>
      {(['bullets', 'numbers'] as const).map(name => (
        <ToolbarButton key={name} icon={name} label={name === 'bullets' ? 'Bulleted list' : 'Numbered list'} pressed={kind === name} onClick={() => setKind(now => now === name ? '' : name)} />
      ))}
    </>
  )
}
const Lists = () => <ToolbarGroup label="Lists"><ListTools /></ToolbarGroup>

export const WrappedControls: Story = {
  render: () => (
    <Sheet width={130}>
      <Toolbar label="Comment formatting">
        <ToolbarGroup label="Text" keep><ToolbarButton icon="bold" label="Bold" /><ToolbarButton icon="italic" label="Italic" /></ToolbarGroup>
        <Lists />
      </Toolbar>
    </Sheet>
  ),
  play: async () => {
    await expect(shown('Bulleted list')).toBeNull()
    await userEvent.click(shown('More tools')!)
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Numbered list' }))
    await resize(300)
    await expect(shown('Numbered list')).toHaveAttribute('aria-pressed', 'true')
  },
}

export const Phone: Story = {
  render: () => (
    <Sheet width={320}>
      <Toolbar label="Formatting" end={<ToolbarSelect label="Mode" shrink value="edit" onChange={() => {}} options={MODES} />}>
        <ToolbarGroup label="History"><ToolbarButton icon="undo" label="Undo" /><ToolbarButton icon="redo" label="Redo" disabled /></ToolbarGroup>
        <ToolbarGroup label="Style" keep><ToolbarSelect label="Text style" value="h2" onChange={() => {}} options={STYLES} width={150} /></ToolbarGroup>
        <ToolbarGroup label="Lists"><ToolbarButton icon="bullets" label="Bulleted list" pressed /><ToolbarButton icon="numbers" label="Numbered list" /></ToolbarGroup>
      </Toolbar>
    </Sheet>
  ),
  play: async () => {
    await expect(shown('Text style: Heading 2')).toBeVisible()
    await expect(shown('Mode: Editing')).toBeVisible()
    await expect(shown('More tools')).toBeVisible()
    await fits()
  },
}

export const LongText: Story = {
  render: () => (
    <Sheet width={420}>
      <Toolbar label="Định dạng" end={<ToolbarSelect label="Chế độ" shrink value="suggest" onChange={() => {}} options={[{ value: 'suggest', label: 'Đề xuất chỉnh sửa cho khách hàng', icon: 'chat' }]} />}>
        <ToolbarGroup label="Kiểu" keep>
          <ToolbarSelect label="Kiểu chữ" value="long" onChange={() => {}} options={[{ value: 'long', label: 'Rechtsschutzversicherungsgesellschaftsangestelltenzahlungserinnerungsbenachrichtig' }, { value: 'p', label: 'Đoạn văn' }]} />
        </ToolbarGroup>
        <ToolbarGroup label="Danh sách"><ToolbarButton icon="checklist" label="Danh sách việc cần làm trước khi gửi hóa đơn" pressed /></ToolbarGroup>
      </Toolbar>
    </Sheet>
  ),
  play: fits,
}

export const States: Story = {
  render: () => (
    <Toolbar label="States">
      <ToolbarGroup label="Rest"><ToolbarButton icon="bold" label="Rest" /><ToolbarButton icon="italic" label="Rest too" /></ToolbarGroup>
      <ToolbarGroup label="Pressed"><ToolbarButton icon="bold" label="Pressed" pressed /><ToolbarButton icon="italic" label="Pressed next to it" pressed /></ToolbarGroup>
      <ToolbarGroup label="Unavailable"><ToolbarButton icon="redo" label="Nothing to redo" disabled /><ToolbarButton icon="bold" label="Pressed and unavailable" pressed disabled /></ToolbarGroup>
      <ToolbarGroup label="Menu"><ToolbarButton icon="grid" label="Table" menu={TABLE} /></ToolbarGroup>
      <ToolbarGroup label="Selects"><ToolbarSelect label="Text style" value="h2" onChange={() => {}} options={STYLES} /><ToolbarSelect label="Mode" shrink value="edit" onChange={() => {}} options={MODES} /></ToolbarGroup>
    </Toolbar>
  ),
  play: async () => {
    const [rest, on] = [shown('Rest')!.getBoundingClientRect(), shown('Pressed')!.getBoundingClientRect()]
    await expect(on.width).toBe(rest.width)
    await expect(on.top).toBe(rest.top)
    await expect(rest.height).toBe(28)
    await expect(bar().getBoundingClientRect().height).toBe(44)
  },
}

export const Dark: Story = { ...States, ...dark }

export const Icons: Story = {
  render: () => (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(8, 96px)', gap: 'var(--space-3)', padding: 'var(--space-4)', background: 'var(--panel)', color: 'var(--body)' }}>
      {[...Object.keys(documentIcons), 'link', 'pencil'].map(name => (
        <span key={name} style={{ display: 'grid', justifyItems: 'center', gap: 'var(--space-2)', fontSize: 'var(--text-xs)' }}>
          <Icon name={name} size={64} /><Icon name={name} />{name}
        </span>
      ))}
    </div>
  ),
}
