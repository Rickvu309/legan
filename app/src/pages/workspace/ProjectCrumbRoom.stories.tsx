import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor } from 'storybook/test'
import { frameReady, inFrame, pageParameters } from '../StoryPage.tsx'

const meta = {
  title: 'Pages/Project crumb room',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const BASE = 'pages--project-detail'
const box = (el: Element) => el.getBoundingClientRect()
const textWidth = (el: Element) => {
  const range = el.ownerDocument.createRange()
  range.selectNodeContents(el)
  return range.getBoundingClientRect().width
}

const crumbAt = (width: number): Story => ({
  ...inFrame(BASE, width, 'Project crumb at ' + width + 'px'),
  name: 'Project crumb at ' + width + 'px is not cut while the row has room for it',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, BASE, (found: Document) => !!found.querySelector('.panel-head .crumb-item:not(.crumb-parent) .ws-crumb-name'))
    const head = doc.querySelector('.panel-head')!
    const crumb = head.querySelector('.crumb')!
    const name = crumb.querySelector('.crumb-item:not(.crumb-parent) .ws-crumb-name')!
    const star = crumb.querySelector('.ws-crumb-acts button')!
    await waitFor(() => expect(name.textContent).toBe('Tax alert'))
    await waitFor(() => {
      const need = textWidth(name)
      const has = box(name).width
      const gap = parseFloat(doc.defaultView!.getComputedStyle(crumb).columnGap) || 0
      const room = box(star).left - box(name).right - gap
      expect(need <= has + 1 || room < 1, 'the name needs ' + need.toFixed(1) + 'px and has ' + has.toFixed(1) + 'px, with ' + room.toFixed(1) + 'px free before the star').toBe(true)
      expect(need, 'Tax alert shows whole').toBeLessThanOrEqual(has + 1)
    }, { timeout: 3000 })
    await expect(box(crumb).right, 'the crumb ends inside the head').toBeLessThanOrEqual(box(head).right)
    await expect(box(star).left, 'the star sits after the name').toBeGreaterThanOrEqual(box(name).right)
    await expect(head.scrollWidth, 'the head does not overflow').toBeLessThanOrEqual(head.clientWidth)
  },
})

export const ProjectCrumbRoomAt320 = crumbAt(320)
export const ProjectCrumbRoomAt390 = crumbAt(390)
export const ProjectCrumbRoomAt1440 = crumbAt(1440)
