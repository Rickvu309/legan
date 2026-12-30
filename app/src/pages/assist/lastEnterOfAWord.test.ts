import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drive, items } from '../../lib/testing/drivePage.ts'

const { CommandMenu, FilterPanel, Menu } = await import('../../design-system/index.ts')

const LAST_OF_A_WORD = { key: 'Enter', keyCode: 229, nativeEvent: { isComposing: false }, currentTarget: { contains: () => true }, target: { closest: () => null }, preventDefault() {}, stopPropagation() {} }

const keyDownOf = (page: ReturnType<typeof drive>) => (event: object) => {
  const run = [...items(page.shown())].map(item => item.props?.['onKeyDown']).find(value => typeof value === 'function') as (event: object) => void
  run(event)
  page.shown()
}

test('the Enter that ends a Vietnamese word makes no label and chooses none', () => {
  const made: string[] = [], chosen: string[] = []
  const page = drive(Menu, {
    anchor: null, search: true, placeholder: 'Add labels…', onClose() {},
    items: ['Đặt hàng', 'Kế hoạch tháng'].map(label => ({ id: label, label, onSelect: () => chosen.push(label) })),
    create: { label: 'Create label', onCreate: (name: string) => made.push(name) },
  })
  const on = (name: string) => [...items(page.shown())].map(item => item.props?.[name]).find(value => typeof value === 'function') as (event: object) => void
  const write = (value: string) => { on('onChange')({ target: { value } }); page.shown() }
  write('Đặt')
  on('onKeyDown')({ ...LAST_OF_A_WORD, keyCode: 13 })
  assert.deepEqual(chosen.splice(0), ['Đặt hàng'])
  write('Kế hoạch tháng 1')
  on('onKeyDown')(LAST_OF_A_WORD)
  assert.deepEqual({ made, chosen }, { made: [], chosen: [] })
  write('Đặt')
  on('onKeyDown')(LAST_OF_A_WORD)
  assert.deepEqual({ made, chosen }, { made: [], chosen: [] })
})

test('the Enter that ends a Vietnamese word chooses nothing in the command menu', () => {
  const ran: string[] = []
  const page = drive(function Shown() {
    return CommandMenu({ inline: true, open: true, onClose() {}, items: ['Đặt hàng', 'Kế hoạch tháng'].map(label => ({ id: label, label, onSelect: () => ran.push(label) })) })
  }, {})
  const press = keyDownOf(page)
  press(LAST_OF_A_WORD)
  press({ ...LAST_OF_A_WORD, key: 'ArrowDown' })
  assert.deepEqual(ran, [])
  press({ ...LAST_OF_A_WORD, keyCode: 13 })
  assert.deepEqual(ran, ['Đặt hàng'])
})

test('the Enter that ends a Vietnamese word is left to the field in the display options', () => {
  let taken = 0
  const press = keyDownOf(drive(FilterPanel, { anchor: null, onClose() {} }))
  const enter = { ...LAST_OF_A_WORD, target: null, preventDefault() { taken++ } }
  press(enter)
  assert.equal(taken, 0)
  press({ ...enter, keyCode: 13 })
  assert.equal(taken, 1)
})
