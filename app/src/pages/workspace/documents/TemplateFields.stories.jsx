import { expect, waitFor } from 'storybook/test'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.jsx'
import { update } from '../../../lib/store.js'
import { addCongVan } from './storySetups.js'

export default {
  title: 'Pages/Template fields',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

const LONG = {
  org: 'Công ty Cổ phần Thương mại và Dịch vụ Kỹ thuật Hoàng Long',
  place: 'Số 126/20 đường Nguyễn Thị Minh Khai, phường Đa Kao, Quận 1, Thành phố Hồ Chí Minh',
  date: '16/12/2026',
  recipient: 'Sở Kế hoạch và Đầu tư Thành phố Hồ Chí Minh, Phòng Đăng ký kinh doanh',
}
const longFields = () => {
  addCongVan()
  update(s => ({ documents: s.documents.map(d => d.id === 'cong-van-gia-han' ? { ...d, fields: { ...d.fields, ...LONG } } : d) }))
}

export const TemplateFieldsLong = { ...page('/document/cong-van-gia-han', { setup: longFields }), name: 'Template fields with long values' }

const LONG_PAGE = 'pages--template-fields-long'
const fieldsAt = width => ({
  ...inFrame(LONG_PAGE, width, 'Template fields at ' + width + 'px'),
  name: 'Template fields at ' + width + 'px stack each label over its whole value',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, LONG_PAGE, found => !!found.querySelector('.ws-tfields'))
    const section = await waitFor(() => { const found = doc.querySelector('.ws-tfields'); expect(found).not.toBeNull(); return found })
    const body = doc.querySelector('.panel-body')
    await expect(body.scrollWidth - body.clientWidth, 'the panel does not scroll sideways').toBe(0)
    const edge = section.getBoundingClientRect().right + 1
    const pairs = [...section.querySelectorAll('.ws-tfield label')].map(label => [label.textContent, label, doc.getElementById(label.htmlFor)])
    for (const [name, , value] of pairs) {
      await expect(value, name + ' has its value').toBeTruthy()
      await expect(value.getBoundingClientRect().right, name + ' value ends inside the column').toBeLessThanOrEqual(edge)
      await expect(value.scrollWidth - value.clientWidth, name + ' value is not cut at the side').toBeLessThanOrEqual(0)
      await expect(value.scrollHeight - value.clientHeight, name + ' value is not cut at the bottom').toBeLessThanOrEqual(1)
      await expect(doc.defaultView.getComputedStyle(value).textOverflow, name).not.toBe('ellipsis')
    }
    let last = -Infinity
    for (const [name, label, value] of pairs) {
      const l = label.getBoundingClientRect()
      const v = value.getBoundingClientRect()
      await expect(l.top, name + ' comes after the field before it').toBeGreaterThanOrEqual(last - 1)
      await expect(v.top, name + ' value sits under its label').toBeGreaterThanOrEqual(l.bottom - 1)
      last = v.bottom
    }
    const number = doc.getElementById('tf-cong-van-gia-han-number')
    const enter = isComposing => { const e = new doc.defaultView.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing }); number.dispatchEvent(e); return e.defaultPrevented }
    await expect(enter(true), 'Enter that finishes an IME word is left to the IME').toBe(false)
    await expect(enter(false), 'a plain Enter adds no line to a one-line field').toBe(true)
    for (const [id, text] of Object.entries(LONG)) await expect(doc.getElementById('tf-cong-van-gia-han-' + id).value).toBe(text)
  },
})
export const TemplateFieldsAt320 = fieldsAt(320)
export const TemplateFieldsAt390 = fieldsAt(390)
