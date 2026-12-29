import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { getState, update } from '../../../lib/store.ts'
import { addCongVan } from './storySetups.ts'
import { demoDocs } from './documentTemplates.ts'
import type { Block } from '../../../../../shared/index.ts'

const meta = {
  title: 'Pages/Template fields',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const LONG = {
  org: 'Công ty Cổ phần Đầu tư Thương mại và Dịch vụ Kỹ thuật Mây Đồng',
  place: 'Số 126/20 đường Nguyễn Thị Minh Khai, phường Đa Kao, Quận 1, Thành phố Hồ Chí Minh',
  date: '16/12/2026',
  recipient: 'Sở Kế hoạch và Đầu tư Thành phố Hồ Chí Minh, Phòng Đăng ký kinh doanh',
}
const longFields = () => {
  addCongVan()
  update(s => ({ documents: s.documents.map(d => d.id === 'cong-van-gia-han' ? { ...d, fields: { ...d.fields, ...LONG } } : d) }))
}

export const TemplateFieldsLong: Story = { ...page('/document/cong-van-gia-han', { setup: longFields }), name: 'Template fields with long values' }

const LONG_PAGE = 'pages--template-fields-long'
const fieldsAt = (width: number): Story => ({
  ...inFrame(LONG_PAGE, width, 'Template fields at ' + width + 'px'),
  name: 'Template fields at ' + width + 'px stack each label over its whole value',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, LONG_PAGE, (found: Document) => !!found.querySelector('.ws-tfields'))
    const section = await waitFor(() => { const found = doc.querySelector('.ws-tfields'); expect(found).not.toBeNull(); return found! })
    const body = doc.querySelector('.panel-body')!
    await expect(body.scrollWidth - body.clientWidth, 'the panel does not scroll sideways').toBe(0)
    const edge = section.getBoundingClientRect().right + 1
    const pairs = [...section.querySelectorAll<HTMLLabelElement>('.ws-tfield label')].map(label => [label.textContent, label, doc.getElementById(label.htmlFor)!] as const)
    for (const [name, , value] of pairs) {
      await expect(value, name + ' has its value').toBeTruthy()
      await expect(value.getBoundingClientRect().right, name + ' value ends inside the column').toBeLessThanOrEqual(edge)
      await expect(value.scrollWidth - value.clientWidth, name + ' value is not cut at the side').toBeLessThanOrEqual(0)
      await expect(value.scrollHeight - value.clientHeight, name + ' value is not cut at the bottom').toBeLessThanOrEqual(1)
      await expect(doc.defaultView!.getComputedStyle(value).textOverflow, name).not.toBe('ellipsis')
    }
    let last = -Infinity
    for (const [name, label, value] of pairs) {
      const l = label.getBoundingClientRect()
      const v = value.getBoundingClientRect()
      await expect(l.top, name + ' comes after the field before it').toBeGreaterThanOrEqual(last - 1)
      await expect(v.top, name + ' value sits under its label').toBeGreaterThanOrEqual(l.bottom - 1)
      last = v.bottom
    }
    const number = doc.getElementById('tf-cong-van-gia-han-number')!
    const enter = (isComposing: boolean) => { const e = new doc.defaultView!.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing }); number.dispatchEvent(e); return e.defaultPrevented }
    await expect(enter(true), 'Enter that finishes an IME word is left to the IME').toBe(false)
    await expect(enter(false), 'a plain Enter adds no line to a one-line field').toBe(true)
    await expect(doc.activeElement, 'Enter on Number moves to Place').toBe(doc.getElementById('tf-cong-van-gia-han-place'))
    await expect(number.enterKeyHint).toBe('next')
    await expect(doc.getElementById('tf-cong-van-gia-han-cc')!.hasAttribute('enterkeyhint'), 'a many-line field keeps the usual return key').toBe(false)
    if (width === 320) {
      const boxes = pairs.map(([, label, value]) => [label.getBoundingClientRect(), value.getBoundingClientRect()] as const)
      const within = Math.max(...boxes.map(([l, v]) => v.top - l.bottom))
      const between = Math.min(...boxes.slice(1).map(([l], i) => l.top - boxes[i]![1].bottom))
      await expect(between, 'pairs sit further apart than a label sits from its value').toBeGreaterThanOrEqual(2 * within)
      for (const [name, label, value] of pairs) {
        const text = value.getBoundingClientRect().top + parseFloat(doc.defaultView!.getComputedStyle(value).paddingTop)
        await expect(text - label.getBoundingClientRect().bottom, name + ' value text starts one small step under its label').toBeLessThanOrEqual(4.5)
        const style = doc.defaultView!.getComputedStyle(value)
        await expect(style.paddingTop, name + ' value box has the same room above and below its text').toBe(style.paddingBottom)
        await expect(value.getBoundingClientRect().top - label.getBoundingClientRect().bottom, name + ' value box starts a hairline under its label').toBeGreaterThanOrEqual(2)
      }
    }
    await expect((doc.getElementById('tf-cong-van-gia-han-parentOrg') as HTMLInputElement).placeholder, 'a placeholder that repeats its label reads Optional').toBe('Optional')
    await expect((doc.getElementById('tf-cong-van-gia-han-number') as HTMLInputElement).placeholder, 'any other placeholder stays as written').toBe('01/2027/CV-AB')
    for (const [id, text] of Object.entries(LONG)) await expect((doc.getElementById('tf-cong-van-gia-han-' + id) as HTMLInputElement | HTMLTextAreaElement).value).toBe(text)
  },
})
export const TemplateFieldsAt320 = fieldsAt(320)
export const TemplateFieldsAt390 = fieldsAt(390)

const addMemo = () => {
  const memo = demoDocs(Date.UTC(2026, 11, 16, 8)).find(d => d.id === 'lease-memo')!
  const me = getState().session.me
  update(s => ({ documents: [{
    id: memo.id, title: memo.title, owner: me, pinned: false, template: memo.template, fields: memo.fields, guidelines: memo.guidelines, body: memo.blocks as Block[],
    project: 'q1-launch', team: 'mkt', visibility: 'Advisory', revision: 1, revisions: [{ n: 1, who: me, date: 'Jan 15, 2027', body: memo.blocks as Block[] }],
    updated: 'Jan 15', group: 'week', touched: Date.now(),
  }, ...s.documents] }))
}

export const TemplateFieldsLastField: Story = {
  ...page('/document/lease-memo', { setup: addMemo }),
  name: 'Template fields, Enter on the last field finishes',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const subject = await c.findByRole('textbox', { name: 'Subject' }) as HTMLTextAreaElement
    await expect(c.getByRole('textbox', { name: 'To' })).toHaveAttribute('enterkeyhint', 'next')
    await expect(subject).toHaveAttribute('enterkeyhint', 'done')
    await userEvent.click(subject)
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(subject).not.toHaveFocus())
    await expect(subject.value).not.toMatch(/\n/)
  },
}

const pressEnter = (field: HTMLElement, mods: KeyboardEventInit) => {
  const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...mods })
  field.dispatchEvent(e)
  return e.defaultPrevented
}

export const TemplateFieldsEnterKeys: Story = {
  ...page('/document/cong-van-gia-han', { setup: addCongVan }),
  name: 'Template fields, Cmd or Ctrl+Enter reaches app shortcuts and Shift+Enter stays put',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const number = await c.findByRole('textbox', { name: 'Number' }) as HTMLTextAreaElement
    const copies = c.getByRole('textbox', { name: 'Copies to' }) as HTMLTextAreaElement
    await userEvent.click(number)
    await expect(pressEnter(number, { metaKey: true }), 'Cmd+Enter is left to app shortcuts').toBe(false)
    await expect(pressEnter(number, { ctrlKey: true }), 'Ctrl+Enter is left to app shortcuts').toBe(false)
    await expect(number).toHaveFocus()
    const value = number.value
    await userEvent.keyboard('{Shift>}{Enter}{/Shift}')
    await expect(number, 'Shift+Enter keeps focus in a one-line field').toHaveFocus()
    await expect(number.value, 'Shift+Enter adds no line to a one-line field').toBe(value)
    const lines = copies.value.split('\n').length
    await userEvent.click(copies)
    await userEvent.keyboard('{Shift>}{Enter}{/Shift}')
    await waitFor(() => expect(copies.value.split('\n'), 'Shift+Enter still adds a line to a many-line field').toHaveLength(lines + 1))
    await expect(copies).toHaveFocus()
  },
}
