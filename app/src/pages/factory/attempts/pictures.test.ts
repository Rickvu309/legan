import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AttemptPicture } from '../../../../../shared/index.ts'
import { notGivenLines, notGivenTitle } from './pictures.ts'

const picture = (where: string, left?: AttemptPicture['left']): AttemptPicture => ({ from: 'blueprint', key: 'BP-1', where, alt: '', name: 'a.png', ...(left && { left }) })

test('a build that was given every picture says nothing', () => {
  assert.equal(notGivenTitle([picture('Design for the blueprint Hero')]), null)
  assert.equal(notGivenTitle([]), null)
})

test('the pictures that were not given are named once for each reason', () => {
  const pictures = [picture('Design for the blueprint Hero', 'runner'), picture('Sent by a customer in FB-1', 'runner'), picture('Picture in the work order WO-1', 'too_large'), picture('Design for the blueprint Footer')]
  assert.equal(notGivenTitle(pictures), '3 pictures were not given to the agent')
  assert.deepEqual(notGivenLines(pictures), [
    'Design for the blueprint Hero, Sent by a customer in FB-1. Legan on that computer is too old for pictures. It updates itself when it is idle.',
    'Picture in the work order WO-1. It is larger than 10 MB.',
  ])
})
