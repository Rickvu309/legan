import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Block, PagePictures, PageShot, WorkPages } from '../../../../../shared/index.ts'
import { update } from '../../../lib/store.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { attempt, showReview, textOnly } from './fixtures.ts'

export default {
  title: 'Pages/Factory pictures',
  id: 'pages-factory-pictures',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const PARTS = ['Paddle out before the town wakes up', 'Three trips', 'What is included', 'What people say', 'Questions', 'Book a trip']

function drawn(width: number, part: number, hue: number, round: number): PageShot {
  const height = part * PARTS.length
  const margin = width > 1000 ? 88 : 20
  const size = width > 1000 ? 44 : 26
  const body = PARTS.map((title, i) => {
    const y = i * part
    const wide = width - 2 * margin
    return `<rect y="${y}" width="${width}" height="${part}" fill="oklch(${i ? i % 2 ? .98 : .93 : .78} ${i ? .01 : .07} ${hue})"/><text x="${margin}" y="${y + size + 40}" font-family="Georgia,serif" font-weight="700" font-size="${size}" fill="oklch(.33 .05 ${hue})">${title}</text><rect x="${margin}" y="${y + size + 72}" width="${wide * .6}" height="10" rx="5" fill="oklch(.33 .05 ${hue} / .35)"/><rect x="${margin}" y="${y + size + 100}" width="${wide}" height="${part - size - 148}" rx="${round}" fill="oklch(.6 .08 ${hue} / .4)"/>`
  }).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`
  return { file: `data:image/svg+xml,${encodeURIComponent(svg)}`, width, height, marks: PARTS.map((_, i) => i * part + 40) }
}

const changed = (path: string, more: Partial<PagePictures> = {}): PagePictures => ({
  path, wide: { before: drawn(1440, 430, 215, 4), after: drawn(1440, 500, 60, 28) }, phone: { before: drawn(390, 560, 215, 4), after: drawn(390, 640, 60, 20) }, ...more,
})
const fresh = (path: string, more: Partial<PagePictures> = {}): PagePictures => ({ path, wide: { after: drawn(1440, 500, 160, 28) }, phone: { after: drawn(390, 640, 160, 20) }, ...more })

const story = (pages: WorkPages): Story => page('/work-order/WO-7/review', { setup: () => showReview({ attempts: [attempt(1, { evidence: textOnly({ pages }) })] }) })

const section = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('region', { name: 'Pictures of the page' }))
const ready = (canvasElement: HTMLElement) => waitFor(() => expect(canvasElement.querySelectorAll('.fac-pic-shot[data-ready]')).toHaveLength(2))

export const BeforeAndAfter: Story = {
  ...story({ shown: [changed('tidewater/index.html')], used: 'Astro: npm run build' }),
  name: 'A changed page, before and after',
  play: async ({ canvasElement }) => {
    const c = await section(canvasElement)
    const slider = c.getByRole('slider', { name: 'Before and after' })
    const frame = canvasElement.querySelector('.fac-pic-frame')!.getBoundingClientRect()
    await ready(canvasElement)
    await expect(canvasElement.querySelector('.fac-pic-frame')!.getBoundingClientRect().height).toBe(frame.height)
    slider.focus()
    await userEvent.keyboard('{ArrowRight}{ArrowRight}')
    await expect(slider).toHaveAttribute('aria-valuenow', '54')
    await userEvent.keyboard('{Shift>}{ArrowLeft}{/Shift}')
    await expect(slider).toHaveAttribute('aria-valuetext', '44% before, 56% after')
    const canvas = canvasElement.querySelector('.fac-pic-canvas')!
    const { left, width, top } = canvas.getBoundingClientRect()
    const at = (share: number) => ({ clientX: left + width * share, clientY: top + 60, button: 0, isPrimary: true, pointerId: 1, pointerType: 'mouse' })
    Object.assign(canvas, { setPointerCapture: () => {} })
    await fireEvent.pointerDown(canvas, at(.3))
    await fireEvent.pointerMove(canvas, at(.7))
    await fireEvent.pointerUp(canvas, at(.7))
    await fireEvent.pointerMove(canvas, at(.2))
    await expect(slider).toHaveAttribute('aria-valuenow', '70')
  },
}

export const SamePlace: Story = {
  ...story({ shown: [changed('tidewater/index.html')] }),
  name: 'The same place stays when the screen changes and when the picture is opened large',
  play: async ({ canvasElement }) => {
    const c = await section(canvasElement)
    await ready(canvasElement)
    const column = (root: ParentNode) => root.querySelector<HTMLElement>('.fac-pic-scroll')!
    const topOf = (root: ParentNode, width: number) => Math.round(column(root).scrollTop * width / column(root).clientWidth)
    await userEvent.click(c.getByRole('radio', { name: 'Wide' }))
    column(canvasElement).scrollTop = 1040 * column(canvasElement).clientWidth / 1440
    await waitFor(() => expect(topOf(canvasElement, 1440)).toBeGreaterThan(1030))
    await new Promise(requestAnimationFrame)
    await userEvent.click(c.getByRole('radio', { name: 'Phone' }))
    await expect(Math.abs(topOf(canvasElement, 390) - 1320)).toBeLessThan(6)
    await userEvent.click(c.getByRole('radio', { name: 'Wide' }))
    await expect(Math.abs(topOf(canvasElement, 1440) - 1040)).toBeLessThan(6)
    await userEvent.click(c.getByRole('button', { name: 'Open large' }))
    const large = await screen.findByRole('dialog', { name: 'tidewater/index.html' })
    await expect(Math.abs(topOf(large, 1440) - 1040)).toBeLessThan(6)
  },
}

export const SeveralPages: Story = {
  ...story({ shown: [changed('tidewater/index.html', { outside: true }), fresh('tidewater/trips/island-loop.html', { late: true }), { path: 'tidewater/booking.html', wide: {}, phone: {}, stuck: true }], more: 2 }),
  name: 'Several changed pages, one new and one that never came to rest',
  play: async ({ canvasElement }) => {
    const c = await section(canvasElement)
    await expect(c.getByText('2 more changed pages aren’t shown.')).toBeVisible()
    const pick = async (now: string, next: string) => {
      await userEvent.click(c.getByRole('button', { name: `Page: ${now}` }))
      await userEvent.click(await screen.findByRole('menuitemradio', { name: next }))
    }
    await pick('tidewater/index.html', 'tidewater/booking.html')
    await expect(c.getByText('This page never came to rest, so a picture is missing.')).toBeVisible()
    await pick('tidewater/booking.html', 'tidewater/trips/island-loop.html')
    await expect(c.getByText('This page is new.')).toBeVisible()
    await expect(c.queryByRole('slider')).toBeNull()
  },
}

const withDesign = (pages: WorkPages): Story => page('/work-order/WO-7/review', { setup: () => {
  const { file, width, height } = drawn(1200, 620, 60, 40)
  const body: Block[] = [{ id: 'look', type: 'picture', file, alt: 'The hero we agreed on', width, height }]
  const path = showReview({ attempts: [attempt(1, { evidence: textOnly({ pages }) })] })
  update(s => ({ factoryRevisions: (s.factoryRevisions ?? []).map(one => one.of === 'bpr-1' && one.n === 2 ? { ...one, body } : one) }))
  return path
} })

export const BesideTheDesign: Story = {
  ...withDesign({ shown: [changed('tidewater/index.html')] }),
  name: 'The blueprint’s design beside the built page, at the same width',
  play: async ({ canvasElement }) => {
    const c = await section(canvasElement)
    await userEvent.click(c.getByRole('radio', { name: 'Wide' }))
    await expect(c.getByText('Taken from commit c70d2e9, 1440 pixels wide')).toBeVisible()
    await userEvent.click(await c.findByRole('radio', { name: 'Design' }))
    await ready(canvasElement)
    const [design, built] = [c.getByRole('img', { name: 'The hero we agreed on' }), c.getByRole('img', { name: 'tidewater/index.html as built' })].map(one => one.getBoundingClientRect())
    await expect(Math.abs(design!.width - built!.width)).toBeLessThan(1)
    await expect(design!.right).toBeLessThanOrEqual(built!.left)
    await expect(design!.top).toBe(built!.top)
    const frame = canvasElement.querySelector('.fac-pic-frame')!.getBoundingClientRect()
    await expect(Math.abs(design!.left - frame.left)).toBeLessThan(1)
    await expect(Math.abs(built!.right - frame.right)).toBeLessThan(1)
    const label = canvasElement.querySelector('.fac-pic-label.is-after')!.getBoundingClientRect()
    await expect(label.left).toBeGreaterThan(built!.left)
  },
}

export const LostPicture: Story = {
  ...story({ shown: [changed('tidewater/index.html', { wide: { before: drawn(1440, 430, 215, 4), after: { ...drawn(1440, 500, 60, 28), file: 'data:image/png;base64,AAAA' } } })] }),
  name: 'A picture that can’t be loaded says so',
  play: async ({ canvasElement }) => {
    const c = await section(canvasElement)
    await userEvent.click(c.getByRole('radio', { name: 'Wide' }))
    await expect(await c.findByText(/This picture couldn’t be loaded/)).toBeVisible()
  },
}

export const NoPage: Story = {
  ...story({ none: 'no_page' }),
  name: 'A build that changed no page says so in one line',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('No pictures: this build changed no web page.')).toBeInTheDocument()
  },
}

export const MacWithoutBrowser: Story = {
  ...story({ none: 'no_mac_browser' }),
  name: 'A Mac without the small browser shows the one command to run',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('button', { name: 'Copy npx playwright install --only-shell chromium' })).toBeInTheDocument()
  },
}

export const NotBuilt: Story = {
  ...story({ none: 'not_served', used: 'Astro: npm run build', said: 'Could not resolve "./Hero.astro" from "src/pages/index.astro"' }),
  name: 'A site that couldn’t be built says what ran, what it said and the way out',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(/Could not resolve/)).toBeInTheDocument()
  },
}
