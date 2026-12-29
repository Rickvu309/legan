import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'

const meta = {
  title: 'Foundations/Visible testing',
  tags: ['!autodocs'],
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const Words = ({ opacity = 0 }: { opacity?: number }) => <section aria-label="Around" style={{ opacity }}><p>Two rooms</p></section>
const LONG = { duration: 60_000, fill: 'both' } as const

const partsOf = (canvasElement: HTMLElement) => {
  const canvas = within(canvasElement)
  return { around: canvas.getByRole('region', { name: 'Around' }), words: canvas.getByText('Two rooms') }
}

export const OnTheWayIn: Story = {
  name: 'Words in a part that has just begun to fade in are visible, before its first frame',
  render: () => <Words />,
  play: async ({ canvasElement }) => {
    const { around, words } = partsOf(canvasElement)
    await expect(words).not.toBeVisible()
    const fade = around.animate([{ opacity: 0 }, { opacity: 1 }], { ...LONG, delay: 60_000 })
    await expect(getComputedStyle(around).opacity).toBe('0')
    await expect(words).toBeVisible()
    fade.pause()
    await expect(words, 'a fade that stands still brings nothing in').not.toBeVisible()
    fade.cancel()
    await expect(words).not.toBeVisible()
  },
}

export const BackIn: Story = {
  name: 'A fade out that turns round counts as a way in, and one that runs on does not',
  render: () => <Words />,
  play: async ({ canvasElement }) => {
    const { around, words } = partsOf(canvasElement)
    const leave = around.animate([{ opacity: 1 }, { opacity: 0 }], { ...LONG, endDelay: 60_000 })
    leave.currentTime = 60_000
    await expect(leave.playState).toBe('running')
    await expect(words, 'the part is on its way out').not.toBeVisible()
    leave.playbackRate = -1
    leave.currentTime = 60_000
    await expect(words).toBeVisible()
    leave.cancel()
  },
}

export const OutOnTopOfIn: Story = {
  name: 'A part that is already taken away again is hidden, even while its way in still runs',
  render: () => <Words />,
  play: async ({ canvasElement }) => {
    const { around, words } = partsOf(canvasElement)
    const enter = around.animate([{ opacity: 0 }, { opacity: 1 }], { ...LONG, delay: 60_000 })
    await expect(words).toBeVisible()
    const leave = around.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 100, fill: 'forwards' })
    leave.finish()
    await expect(enter.playState).toBe('running')
    await expect(words).not.toBeVisible()
    leave.cancel()
    await expect(words).toBeVisible()
    enter.cancel()
  },
}

export const HiddenOtherwise: Story = {
  name: 'A fade in shows nothing that is hidden in another way',
  render: () => <Words />,
  play: async ({ canvasElement }) => {
    const { around, words } = partsOf(canvasElement)
    const fade = around.animate([{ opacity: 0 }, { opacity: 1 }], { ...LONG, delay: 60_000 })
    for (const [property, value] of [['display', 'none'], ['visibility', 'hidden'], ['opacity', '0']] as const) {
      words.style.setProperty(property, value)
      await expect(words, `${property}: ${value}`).not.toBeVisible()
      words.style.removeProperty(property)
      await expect(words).toBeVisible()
    }
    words.hidden = true
    await expect(words, 'the hidden attribute').not.toBeVisible()
    words.hidden = false
    fade.cancel()
    const pulse = around.animate([{ opacity: 0 }, { opacity: 1 }], { ...LONG, delay: 60_000, iterations: Infinity })
    await expect(words, 'an endless pulse never arrives').not.toBeVisible()
    pulse.cancel()
  },
}

export const InsideAFrame: Story = {
  name: 'Words inside a frame are judged the same way',
  render: () => <iframe title="Inside" />,
  play: async ({ canvasElement }) => {
    const inside = within(canvasElement).getByTitle<HTMLIFrameElement>('Inside').contentDocument!
    const words = inside.body.appendChild(inside.createElement('p'))
    words.textContent = 'Two rooms'
    await expect(words).toBeVisible()
    inside.body.style.opacity = '0'
    await expect(words).not.toBeVisible()
    const fade = inside.body.animate([{ opacity: 0 }, { opacity: 1 }], { ...LONG, delay: 60_000 })
    await expect(words).toBeVisible()
    fade.cancel()
  },
}
