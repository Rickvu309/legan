import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect } from 'storybook/test'
import { frameReady, inFrame } from './StoryPage.tsx'

const meta = {
  title: 'Checks/Frame story',
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen' },
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const INNER = 'checks-frame-story--frame-inner'

export const FrameInner: Story = { render: () => <p className="frame-inner">Inside the frame</p>, name: 'Frame inner', loaders: [async () => {
    if (window.frameElement?.getAttribute('title') !== 'A page that never mounts') return {}
    const channel = (window.parent as Window & { __STORYBOOK_ADDONS_CHANNEL__?: { last: (event: string) => unknown[] | undefined } }).__STORYBOOK_ADDONS_CHANNEL__
    const end = Date.now() + 3000
    while (Date.now() < end && !channel?.last('storyRendered')) await new Promise(done => setTimeout(done, 1))
    return {}
  }] }

export const FrameReadyAfterThrows: Story = {
  ...inFrame(INNER, 240, 'A page still mounting'),
  name: 'frameReady keeps waiting while ready throws, then resolves',
  play: async ({ canvasElement }) => {
    let calls = 0
    const { doc } = await frameReady(canvasElement, INNER, found => {
      calls += 1
      if (calls <= 2) throw new Error('not mounted yet, call ' + calls)
      return !!found.querySelector('.frame-inner')
    })
    expect(calls).toBeGreaterThanOrEqual(3)
    expect(doc.querySelector('.frame-inner')).toHaveTextContent('Inside the frame')
  },
}

export const FrameReadyTimesOut: Story = {
  ...inFrame(INNER, 240, 'A page that never mounts'),
  name: 'frameReady times out with what it waited for and the last error',
  play: async ({ canvasElement }) => {
    let calls = 0
    const failed = await frameReady(canvasElement, INNER, () => {
      calls += 1
      throw new Error('still mounting, call ' + calls)
    }, 600).then(() => null, error => error)
    expect(failed, 'frameReady gave up').toBeInstanceOf(Error)
    expect(failed.message).toContain('The page inside the frame never got ready')
    expect(calls).toBeGreaterThan(2)
    expect(failed.cause?.message).toBe('still mounting, call ' + calls)
    await frameReady(canvasElement, INNER, found => !!found.querySelector('.frame-inner'))
  },
}
