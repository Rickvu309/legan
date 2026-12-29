import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect } from 'storybook/test'
import { settled, watchEntrances } from './motion.ts'

const meta = {
  title: 'Foundations/Motion testing',
  tags: ['!autodocs'],
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const RISE = '@keyframes settled-rise { from { transform: translateY(8px); } }'
const Box = ({ animated }: { animated?: boolean }) => <>
  <style>{RISE}</style>
  <div data-testid="box" style={{ width: 120, height: 40, background: 'var(--raised)', animation: animated ? 'settled-rise 300ms linear' : 'none' }} />
</>

const boxIn = (canvasElement: HTMLElement) => canvasElement.querySelector<HTMLElement>('[data-testid=box]')!
const wait = (ms: number) => new Promise<void>(done => setTimeout(done, ms))

export const RestartedEntrance: Story = {
  name: 'settled waits for an entrance that is cancelled and started again',
  render: () => <Box animated />,
  play: async ({ canvasElement }) => {
    const box = boxIn(canvasElement)
    const first = box.getAnimations()[0] as CSSAnimation | undefined
    await expect(first?.animationName, 'the box enters').toBe('settled-rise')
    let second = null as Animation | null | undefined
    const restart = wait(80).then(() => {
      box.style.display = 'none'
      void box.offsetWidth
      box.style.display = ''
      second = box.getAnimations()[0]
    })
    await settled(box)
    await restart
    await expect(first!.playState, 'the first run was cancelled').toBe('idle')
    await expect(second?.playState, 'settled resolved only after the second run finished').toBe('finished')
    await expect(getComputedStyle(box).transform, 'the box is at rest').toBe('none')
  },
}

export const LateEntrance: Story = {
  name: 'settled waits for an entrance that starts a frame after it is called',
  render: () => <Box />,
  play: async ({ canvasElement }) => {
    const box = boxIn(canvasElement)
    let late = null as Animation | null
    requestAnimationFrame(() => { late = box.animate([{ transform: 'translateY(8px)' }, { transform: 'none' }], 300) })
    await settled(box)
    await expect(late?.playState, 'settled resolved only after the late run finished').toBe('finished')
  },
}

export const Endless: Story = {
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

const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
const enter = (el: Element) => el.dispatchEvent(new AnimationEvent('animationstart', { animationName: 'enter', bubbles: true }))

export const EntrancesOfOneFrame: Story = {
  name: 'watchEntrances lists the entrances of one frame in page order, and those of two frames as they came',
  render: () => <ol data-testid="list"><li>Question</li><li>Answer</li></ol>,
  play: async ({ canvasElement }) => {
    const list = canvasElement.querySelector('[data-testid=list]')!
    const [question, answer] = [...list.children] as [Element, Element]
    const watch = watchEntrances(list)
    await frame()
    enter(answer)
    enter(question)
    await expect(watch.entered.map(el => el.textContent)).toEqual(['Question', 'Answer'])
    await frame()
    enter(answer)
    await frame()
    enter(question)
    watch.stop()
    await expect(watch.entered.map(el => el.textContent)).toEqual(['Question', 'Answer', 'Answer', 'Question'])
  },
}
