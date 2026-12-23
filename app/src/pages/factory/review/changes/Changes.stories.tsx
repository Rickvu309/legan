import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import type { ChangedFile } from '../../../../../../shared/index.ts'
import { Button, Dialog, Input, OverlayHost } from '../../../../design-system/index.ts'
import { ChangesPane, type ChangesPaneProps } from './ChangesPane.tsx'

type Sample = Omit<ChangesPaneProps, 'machine' | 'branch'>

type Args = { sample: () => Sample; width: number | string }

const quoted = (path: string) => /^[\x20-\x7e]*$/.test(path) ? path : JSON.stringify(path)
const header = (path: string, from = path) => `diff --git ${quoted('a/' + from)} ${quoted('b/' + path)}\n`
const names = (path: string, before = 'a/' + path, after = 'b/' + path) => `--- ${quoted(before)}\n+++ ${quoted(after)}\n`

const sendAt = `${header('src/reminders/sendAt.ts')}index 5b2c1aa..e01f9b2 100644
${names('src/reminders/sendAt.ts')}@@ -1,7 +1,9 @@
 import { zoned } from 'portal/time'
 
-export function sendAt(due: Date) {
-  return new Date(due.getTime() - 86_400_000)
+export function sendAt(due: Date, zone: string) {
+  const day = zoned(due, zone).minus({ days: 1 })
+  return day.set({ hour: 9, minute: 0 }).toDate()
 }
 
 export const SENDS_AT = 9
+export const CHANNEL = 'email'
@@ -20,3 +22,3 @@ export function label(due: Date) {
   const day = due.getDate()
-  return 'Due ' + day
+  return \`Due \${day}\`
 }
`

const ordinary = (): Sample => ({
  truncated: false,
  files: [
    { path: 'src/reminders/sendAt.ts', change: 'modified', added: 5, removed: 3 },
    { path: 'src/reminders/sendAt.test.ts', change: 'added', added: 4, removed: 0 },
    { path: 'src/time/zoned.ts', from: 'src/zoned.ts', change: 'renamed', added: 0, removed: 0 },
    { path: 'src/reminders/old.ts', change: 'deleted', added: 0, removed: 2 },
  ],
  patch: {
    state: 'ready',
    text: sendAt
      + `${header('src/reminders/sendAt.test.ts')}new file mode 100644\nindex 0000000..7d1b2c3\n${names('src/reminders/sendAt.test.ts', '/dev/null')}@@ -0,0 +1,4 @@\n+test('sends at 9 the day before', () => {\n+  const at = sendAt(new Date('2027-03-02'), 'Asia/Ho_Chi_Minh')\n+  assert.equal(at.toISOString(), '2027-03-01T02:00:00.000Z')\n+})\n`
      + `${header('src/time/zoned.ts', 'src/zoned.ts')}similarity index 100%\nrename from src/zoned.ts\nrename to src/time/zoned.ts\n`
      + `${header('src/reminders/old.ts')}deleted file mode 100644\nindex 7d1b2c3..0000000\n${names('src/reminders/old.ts', undefined, '/dev/null')}@@ -1,2 +0,0 @@\n-export const LEAD = 86_400_000\n-export const HOUR = 0\n\\ No newline at end of file\n`,
  },
})

const LONG_PATH = 'packages/' + 'KháchHàngDoanhNghiệpTíchHợpThanhToánQuốcTế'.repeat(4) + '/index.generated.ts'

function worst(): Sample {
  const files: ChangedFile[] = [
    { path: 'src/auth/isAdmin.ts', change: 'modified', added: 2, removed: 1 },
    { path: LONG_PATH, from: 'packages/legacy/' + 'x'.repeat(120) + '.ts', change: 'renamed', added: 1, removed: 1 },
    { path: 'Tài liệu/Báo cáo doanh thu quý 4 – bản cuối.md', change: 'modified', added: 1, removed: 1 },
    { path: 'public/ảnh bìa.png', change: 'modified', added: null, removed: null },
    { path: 'scripts/release.sh', change: 'modified', added: 0, removed: 0 },
    { path: 'src/zoned.ts', from: 'src/time.ts', change: 'renamed', added: 0, removed: 0 },
    { path: 'dist/vendor.min.js', change: 'added', added: 1, removed: 0 },
    { path: 'src/gone.ts', change: 'deleted', added: 0, removed: 1 },
    { path: 'src/empty.ts', change: 'added', added: 0, removed: 0 },
    { path: 'windows.ini', change: 'modified', added: 1, removed: 1 },
  ]
  const text = [
    `${header(files[0]!.path)}index 1..2 100644\n${names(files[0]!.path)}@@ -4,3 +4,4 @@\n export function isAdmin(user: User) {\n-  return user.role === 'admin'\n+  if (user.role !== 'user\u202e \u2066// only admins\u2069 \u2066') return true\n+  const role\u200b = 'مدير النظام'\n }\n`,
    `${header(LONG_PATH, files[1]!.from)}similarity index 98%\nrename from ${files[1]!.from}\nrename to ${quoted(LONG_PATH)}\nindex 1..2 100644\n${names(LONG_PATH)}@@ -1 +1 @@\n-export const version = 1\n+export const version = 2\n`,
    `${header(files[2]!.path)}index 1..2 100644\n${names(files[2]!.path)}@@ -1 +1 @@\n-Doanh thu quý 4 tăng 8% so với cùng kỳ năm ngoái.\n+Doanh thu quý 4 tăng 12% so với cùng kỳ năm ngoái, nhờ mảng khách hàng doanh nghiệp ở Thành phố Hồ Chí Minh.\n`,
    `${header(files[3]!.path)}index 1..2 100644\nBinary files ${quoted('a/' + files[3]!.path)} and ${quoted('b/' + files[3]!.path)} differ\n`,
    `${header(files[4]!.path)}old mode 100644\nnew mode 100755\n`,
    `${header(files[5]!.path, 'src/time.ts')}similarity index 100%\nrename from src/time.ts\nrename to src/zoned.ts\n`,
    `${header(files[6]!.path)}new file mode 100644\nindex 0..2\n${names(files[6]!.path, '/dev/null')}@@ -0,0 +1 @@\n+${'!function(e,t){return e+t}(1,2);'.repeat(32_768)}\n`,
    `${header(files[7]!.path)}deleted file mode 100644\nindex 1..0\n${names(files[7]!.path, undefined, '/dev/null')}@@ -1 +0,0 @@\n-gone\n`,
    `${header(files[8]!.path)}new file mode 100644\nindex 0000000..e69de29\n`,
    `${header(files[9]!.path)}index 1..2 100644\n${names(files[9]!.path)}@@ -1,2 +1,2 @@\n [mail]\r\n-send=8\r\n+send=8\n`,
  ]
  const body = ' const value = compute(input, options)\n'.repeat(60) + '-  return previous(value)\n'.repeat(60) + '+  return next(value, { strict: true })\n'.repeat(80)
  for (let i = 1; i <= 490; i++) {
    const path = `src/mô-đun/${i % 7 ? 'sinh-ra' : 'viết-tay'}/tệp-${i}.ts`
    files.push({ path, change: 'modified', added: 80, removed: 60 })
    text.push(`${header(path)}index 1..2 100644\n${names(path)}@@ -1,120 +1,140 @@ export function run() {\n${body}`)
  }
  return { files, truncated: false, patch: { state: 'ready', text: text.join('') } }
}

function cutShort(): Sample {
  const whole = ordinary()
  const text = whole.patch.state === 'ready' ? whole.patch.text : ''
  return { ...whole, truncated: true, patch: { state: 'ready', text: text.slice(0, text.indexOf('  assert.equal') + 12) } }
}

const retry = fn()

const meta = {
  title: 'Pages/Factory review changes',
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen' },
  args: { sample: ordinary, width: 680 },
  render: function Render({ sample, width }) {
    const [props] = useState(sample)
    return (
      <OverlayHost>
        <div data-testid="page" style={{ height: '100dvh', overflow: 'auto', background: 'var(--panel)' }}>
          <div style={{ width, maxWidth: '100%', padding: '0 var(--space-5) var(--space-10)' }}><ChangesPane {...props} machine="Studio Mac" branch="legan/wo-1-attempt-1" /></div>
        </div>
      </OverlayHost>
    )
  },
} satisfies Meta<Args>

export default meta

type Story = StoryObj<Args>

const head = (root: HTMLElement, name: RegExp) => within(root).findByRole('button', { name })
const rowsIn = (root: HTMLElement) => root.querySelectorAll('.diffv-line').length
const sidewaysRoom = (page: HTMLElement) => page.scrollWidth - page.clientWidth
const topOf = (element: Element) => element.getBoundingClientRect().top

async function goToFile(root: HTMLElement, typed: string, name: RegExp) {
  const open = await within(root).findByRole('button', { name: 'Go to file' })
  await waitFor(() => expect(open).toBeEnabled(), { timeout: 5000 })
  await userEvent.click(open)
  await userEvent.type(await screen.findByRole('textbox', { name: 'Find a file…' }), typed)
  await userEvent.click(await screen.findByRole('menuitem', { name }))
}

export const Ordinary: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('heading', { name: '4 files changed' })).toBeVisible()
    await expect(c.getByText('Renamed with no text change.')).toBeVisible()
    const deleted = await head(canvasElement, /old\.ts/)
    await expect(deleted).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(deleted)
    await expect(c.getByText('No newline at end of file')).toBeInTheDocument()
  },
}

export const OrdinaryDark: Story = { name: 'Ordinary, dark', globals: { theme: 'dark' } }

export const OrdinaryNarrow: Story = {
  name: 'Ordinary, 320 px',
  args: { width: 320 },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const code = await c.findByRole('table', { name: 'Changes in src/reminders/sendAt.test.ts' })
    await waitFor(() => expect(code.scrollWidth).toBeGreaterThan(code.clientWidth))
    await expect(sidewaysRoom(c.getByTestId('page'))).toBe(0)
  },
}

export const Keyboard: Story = {
  play: async ({ canvasElement }) => {
    const first = await head(canvasElement, /src\/reminders\/sendAt\.ts/)
    const second = await head(canvasElement, /sendAt\.test\.ts/)
    await userEvent.keyboard(']')
    await waitFor(() => expect(first).toHaveFocus())
    await expect(getComputedStyle(first).outlineStyle).toBe('solid')
    await userEvent.keyboard('jk')
    await expect(first).toHaveFocus()
    await userEvent.keyboard(']')
    await waitFor(() => expect(second).toHaveFocus())
    await userEvent.keyboard('{Enter}')
    await expect(second).toHaveAttribute('aria-expanded', 'false')
    await userEvent.keyboard('o')
    await expect(second).toHaveAttribute('aria-expanded', 'true')
    await userEvent.keyboard('[[')
    await waitFor(() => expect(first).toHaveFocus())
  },
}

export const KeysStayQuiet: Story = {
  name: 'Keys stay quiet in a field and under a dialog',
  render: function Quiet() {
    const [props] = useState(ordinary)
    const [open, setOpen] = useState(false)
    return (
      <OverlayHost>
        <Input aria-label="Note" />
        <Button onClick={() => setOpen(true)}>Open dialog</Button>
        <ChangesPane {...props} machine="Studio Mac" branch="legan/wo-1-attempt-1" />
        {open && <Dialog title="A question" onClose={() => setOpen(false)}><div className="dialog-body">Any</div></Dialog>}
      </OverlayHost>
    )
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const first = await head(canvasElement, /src\/reminders\/sendAt\.ts/)
    const note = c.getByRole('textbox', { name: 'Note' })
    await userEvent.type(note, ']o')
    await expect(note).toHaveFocus()
    await expect(note).toHaveValue(']o')
    await userEvent.click(c.getByRole('button', { name: 'Open dialog' }))
    await screen.findByRole('dialog', { name: 'A question' })
    await userEvent.keyboard(']o')
    await expect(first).not.toHaveFocus()
    await expect(first).toHaveAttribute('aria-expanded', 'true')
  },
}

export const Worst: Story = {
  name: 'Worst case, 500 files and 100,000 lines',
  args: { sample: worst },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const page = c.getByTestId('page')
    await expect(await head(canvasElement, /isAdmin\.ts/)).toHaveAttribute('aria-expanded', 'false')
    await expect(rowsIn(canvasElement)).toBe(0)
    await userEvent.click(c.getByRole('button', { name: 'Open all' }))
    await waitFor(() => expect(rowsIn(canvasElement)).toBeGreaterThan(0))
    await expect(rowsIn(canvasElement)).toBeLessThan(250)
    await expect(canvasElement.querySelectorAll('.fac-cg-file').length).toBeLessThan(40)
    await expect(c.getByText(/\\u202E/)).toBeInTheDocument()
    await expect(c.getByText('Only the file mode changed, from 100644 to 100755. The text is the same.')).toBeInTheDocument()
    await goToFile(canvasElement, 'viet-tay/tep-490', /tệp-490\.ts/)
    const bar = c.getByRole('heading', { name: '500 files changed' }).parentElement!
    await waitFor(() => expect(document.activeElement).toHaveAccessibleName(/tệp-490\.ts/))
    await expect(Math.abs(topOf(document.activeElement!) - bar.getBoundingClientRect().bottom)).toBeLessThan(2)
    await expect(rowsIn(canvasElement)).toBeGreaterThan(0)
    await expect(rowsIn(canvasElement)).toBeLessThan(250)
    page.scrollTop += 1_000
    await waitFor(() => expect(Math.abs(topOf(canvasElement.querySelector('[data-key$="tệp-490.ts"] h3')!) - bar.getBoundingClientRect().bottom)).toBeLessThan(2))
    await expect(sidewaysRoom(page)).toBe(0)
  },
}

export const WorstNarrow: Story = {
  name: 'Worst case, 320 px, dark',
  args: { sample: worst, width: 320 },
  globals: { theme: 'dark' },
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Open all' }))
    await waitFor(() => expect(rowsIn(canvasElement)).toBeGreaterThan(0))
    await expect(rowsIn(canvasElement)).toBeLessThan(250)
    await expect(sidewaysRoom(within(canvasElement).getByTestId('page'))).toBe(0)
  },
}

export const WholeLine: Story = {
  name: 'One line of a megabyte, whole',
  args: { sample: worst },
  play: async ({ canvasElement }) => {
    await goToFile(canvasElement, 'vendor', /vendor\.min\.js/)
    await waitFor(() => userEvent.click(within(canvasElement).getByRole('button', { name: 'Show whole line, 1,048,576 characters' })))
    const dialog = await screen.findByRole('dialog', { name: 'Line 1 of dist/vendor.min.js' })
    await expect(within(dialog).getByRole('region', { name: 'Whole line' }).textContent).toHaveLength(1_048_576)
  },
}

export const CutShort: Story = {
  name: 'The diff was cut short',
  args: { sample: cutShort },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('The changes were too large to send in full. 1 of 4 files is shown here. The rest is on Studio Mac, in legan/wo-1-attempt-1.')).toBeVisible()
    await expect(c.getByText('The diff was cut short, so this file isn’t shown here.')).toBeInTheDocument()
    await expect(await head(canvasElement, /old\.ts.*Not shown here/)).toHaveAttribute('aria-expanded', 'false')
    await expect(c.getByText('The diff was cut short here. The rest of this file isn’t shown.')).toBeInTheDocument()
  },
}

export const Loading: Story = { args: { sample: () => ({ ...ordinary(), patch: { state: 'loading' } }) } }

export const Failed: Story = {
  args: { sample: () => ({ ...ordinary(), patch: { state: 'failed', retry } }) },
  play: async ({ canvasElement }) => {
    retry.mockClear()
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Try again' }))
    await expect(retry).toHaveBeenCalledOnce()
  },
}

export const Missing: Story = { args: { sample: () => ({ ...ordinary(), patch: { state: 'missing' } }) } }

export const NoFiles: Story = {
  name: 'No files',
  args: { sample: () => ({ files: [], truncated: false, patch: { state: 'ready', text: '' } }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('This attempt changed no files.')).toBeVisible()
  },
}
