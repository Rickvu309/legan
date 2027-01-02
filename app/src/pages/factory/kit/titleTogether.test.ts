import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drive, items } from '../../../lib/testing/drivePage.ts'

const { Title } = await import('./RecordPage.tsx')

type Field = { value: string; onFocus(): void; onBlur(): void; onChange(event: object): void; onKeyDown(event: object): void }

function open() {
  const props = { label: 'Title', value: 'Stock', onChange: (title: string) => { sent.push(title); props.value = title } }
  const sent: string[] = []
  const page = drive(Title, props)
  const field = () => [...items(page.shown())].map(item => item.props as Field | undefined).find(one => one?.onKeyDown)!
  return { props, sent, field, type: (value: string) => field().onChange({ target: { value } }), leave: page.leave }
}

test('a title changed by someone else shows in the field a person is in, also after their own words were saved', t => {
  const { props, field, type, leave } = open()
  t.after(leave)
  field().onFocus()
  props.value = 'Stock by Ben'
  assert.equal(field().value, 'Stock by Ben')
  type('Stock by Ben and Ann ')
  assert.equal(field().value, 'Stock by Ben and Ann ')
  props.value = 'Ben again'
  assert.equal(field().value, 'Ben again')
})

test('Escape does not put an older title over the one someone else wrote', t => {
  const { props, sent, field, leave } = open()
  t.after(leave)
  field().onFocus()
  props.value = 'Stock by Ben'
  field()
  field().onKeyDown({ key: 'Escape', nativeEvent: {}, preventDefault() {}, stopPropagation() {}, currentTarget: { blur: () => field().onBlur() } })
  assert.deepEqual([sent.filter(title => title !== 'Stock by Ben'), field().value], [[], 'Stock by Ben'])
})
