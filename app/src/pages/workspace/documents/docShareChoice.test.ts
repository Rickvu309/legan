import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drive, emptyWorkspace, items } from '../../../lib/testing/drivePage.ts'

const { getState, update } = await import('../../../lib/store.ts')
const { SharePopover } = await import('./DocShare.tsx')

type Run = (event: object) => void
const person = (id: string, name: string) => ({ id, name, email: `${id}@xuongmoc.example`, initials: name[0]!, color: 'gray' })

test('Enter in the share list adds the chosen person also when a person comes above them, and nobody when they have gone', () => {
  const { me } = emptyWorkspace()
  const [an, binh, chi] = [person('an', 'An'), person('binh', 'Bình'), person('chi', 'Chi')]
  const self = getState().people.filter(p => p.id === me)
  const team = (...others: ReturnType<typeof person>[]) => update({ people: [...self, ...others] } as Parameters<typeof update>[0])
  team(binh, chi)
  update({ documents: [{ id: 'plan', title: 'Kế hoạch', owner: me, access: [{ person: me, role: 'Owner' }] }] })
  const body = [...items(drive(SharePopover, { id: 'plan', anchor: null, onClose() {} }).shown())].find(item => (item.type as { name?: string } | undefined)?.name === 'ShareBody')!
  const page = drive(body.type as (props: object) => unknown, body.props!)
  const field = () => [...items(page.shown())].map(item => item.props).find(props => props?.['role'] === 'combobox')!
  const type = (value: string) => { (field()['onChange'] as Run)({ target: { value } }); page.shown() }
  const press = (key: string) => { (field()['onKeyDown'] as Run)({ key, preventDefault() {}, stopPropagation() {} }); page.shown() }
  const shared = () => getState().documents[0]!.access!.flatMap(one => one.person && one.person !== me ? [one.person] : [])
  type('xuongmoc')
  press('ArrowDown')
  team(an, binh, chi)
  press('Enter')
  assert.deepEqual(shared(), ['chi'])
  type('xuongmoc')
  press('ArrowDown')
  team(an, chi)
  press('Enter')
  assert.deepEqual([shared(), field()['aria-activedescendant']], [['chi'], undefined])
  press('ArrowUp')
  press('Enter')
  assert.deepEqual(shared(), ['chi', 'an'])
})
