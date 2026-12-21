import { expect } from 'storybook/test'
import { settled } from './motion.js'

export default {
  title: 'Foundations/Motion testing',
  tags: ['!autodocs'],
}

const RISE = '@keyframes settled-rise { from { transform: translateY(8px); } }'
const Box = ({ animated }) => <>
  <style>{RISE}</style>
  <div data-testid="box" style={{ width: 120, height: 40, background: 'var(--raised)', animation: animated ? 'settled-rise 300ms linear' : 'none' }} />
</>

const boxIn = canvasElement => canvasElement.querySelector('[data-testid=box]')
const wait = ms => new Promise(done => setTimeout(done, ms))

export const RestartedEntrance = {
  name: 'settled waits for an entrance that is cancelled and started again',
  render: () => <Box animated />,
  play: async ({ canvasElement }) => {
    const box = boxIn(canvasElement)
    const first = box.getAnimations()[0]
    await expect(first?.animationName, 'the box enters').toBe('settled-rise')
    let second = null
    const restart = wait(80).then(() => {
      box.style.display = 'none'
      void box.offsetWidth
      box.style.display = ''
      second = box.getAnimations()[0]
    })
    await settled(box)
    await restart
    await expect(first.playState, 'the first run was cancelled').toBe('idle')
    await expect(second?.playState, 'settled resolved only after the second run finished').toBe('finished')
    await expect(getComputedStyle(box).transform, 'the box is at rest').toBe('none')
  },
}

export const LateEntrance = {
  name: 'settled waits for an entrance that starts a frame after it is called',
  render: () => <Box />,
  play: async ({ canvasElement }) => {
    const box = boxIn(canvasElement)
    let late = null
    requestAnimationFrame(() => { late = box.animate([{ transform: 'translateY(8px)' }, { transform: 'none' }], 300) })
    await settled(box)
    await expect(late?.playState, 'settled resolved only after the late run finished').toBe('finished')
  },
}

export const Endless = {
  name: 'settled ignores an endless animation and returns',
  render: () => <Box />,
  play: async ({ canvasElement }) => {
    const box = boxIn(canvasElement)
    const spin = box.animate([{ opacity: 1 }, { opacity: 0.5 }], { duration: 400, iterations: Infinity })
    await settled(box)
    await expect(spin.playState).toBe('running')
    spin.cancel()
  },
}
