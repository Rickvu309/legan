import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makePositions } from './positions.ts'

type Fake = { parentElement: Fake | null; scrollLeft: number; scrollTop: number; at: { x: number; y: number }; reads: number; contains: (other: Fake) => boolean; getBoundingClientRect: () => object }

const fake = (parent: Fake | null, x: number, y: number): Fake => {
  const el: Fake = {
    parentElement: parent, scrollLeft: 0, scrollTop: 0, at: { x, y }, reads: 0,
    contains: other => { for (let up: Fake | null = other; up; up = up.parentElement) if (up === el) return true; return false },
    getBoundingClientRect: () => {
      el.reads += 1
      return { left: el.at.x, top: el.at.y, right: el.at.x + 100, bottom: el.at.y + 50, width: 100, height: 50 }
    },
  }
  return el
}

const board = fake(null, 0, 0)
const column = fake(board, 300, 100)
const card = fake(column, 310, 200)
const elsewhere = fake(board, 600, 100)
const as = (el: Fake) => el as unknown as Element

test('a position is read once and moves with what scrolls around it', () => {
  const seen = makePositions()
  assert.equal(seen.box(as(card)).top, 200)
  seen.box(as(column))
  seen.box(as(elsewhere))
  column.scrollTop = 120
  seen.scrolled(as(column))
  assert.equal(seen.box(as(card)).top, 80)
  assert.equal(seen.box(as(column)).top, 100)
  board.scrollLeft = 40
  seen.scrolled(as(board))
  assert.equal(seen.box(as(card)).left, 270)
  assert.equal(seen.box(as(card)).top, 80)
  assert.equal(seen.box(as(column)).left, 260)
  assert.equal(seen.box(as(elsewhere)).left, 560)
  assert.deepEqual([card.reads, column.reads, elsewhere.reads], [1, 1, 1])
  seen.forget()
  seen.box(as(card))
  assert.equal(card.reads, 2)
})
