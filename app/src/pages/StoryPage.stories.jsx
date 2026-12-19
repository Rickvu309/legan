import { expect } from 'storybook/test'
import { frameReady, inFrame } from './StoryPage.jsx'

export default {
  title: 'Checks/Frame story',
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen' },
}

const INNER = 'checks-frame-story--frame-inner'

export const FrameInner = { render: () => <p className="frame-inner">Inside the frame</p>, name: 'Frame inner' }

export const FrameReadyAfterThrows = {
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

export const FrameReadyTimesOut = {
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
  },
}
