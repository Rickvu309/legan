import { test } from 'node:test'
import assert from 'node:assert/strict'
import { attachExamples, checkLayers, inspectModule, layerReader, localPath } from './atomic-design.mjs'

const ds = '/src/design-system'
const atom = ds + '/components/forms/Input'
const peer = ds + '/components/forms/Toggle'
const molecule = ds + '/components/forms/Field'
const template = ds + '/templates/Frame'

function inspectTree(changes = {}, layers = checkLayers) {
  const tree = {
    [ds + '/index.ts']: "export { Input } from './components/forms/Input/Input.jsx'",
    [atom + '/Input.jsx']: 'export const Input = () => <input />',
    [atom + '/Input.stories.jsx']: "export default { title: 'Atoms/Forms/Input' }",
    [peer + '/Toggle.jsx']: "import { Input } from '../Input/Input'",
    [peer + '/Toggle.stories.jsx']: "export default { title: 'Atoms/Forms/Toggle' }",
    [molecule + '/Field.jsx']: "import { Input } from '../Input/Input.jsx'",
    [molecule + '/Field.stories.jsx']: "export default { title: 'Molecules/Forms/Field' }",
    [template + '/Frame.jsx']: "import '../../components/forms/Field/Field.jsx'",
    [template + '/Frame.stories.jsx']: "export default { title: 'Templates/Frame' }",
    ...changes,
  }
  for (const [file, source] of Object.entries(tree)) if (source === undefined) delete tree[file]
  const issues = []
  const parts = layers({ ds, files: Object.keys(tree), parts: [atom, peer, molecule, template], read: f => tree[f], report: (file, line, message) => issues.push(message) })
  return { issues, parts }
}

const check = changes => inspectTree(changes).issues

test('repeated catalog reads inspect only changed files and rebuild links and diagnostics', () => {
  const parsed = []
  const layers = layerReader((source, file) => {
    parsed.push(file)
    return inspectModule(source, file)
  })
  const compare = changes => {
    parsed.length = 0
    assert.deepEqual(inspectTree(changes, layers), inspectTree(changes))
    return [...parsed]
  }
  const story = atom + '/Input.stories.jsx'
  const input = atom + '/Input.jsx'
  assert.ok(compare({}).includes(story))
  assert.deepEqual(compare({}), [])
  assert.deepEqual(compare({ [story]: "export default { title: 'Atoms/Forms/Label' }" }), [story])
  assert.deepEqual(compare({ [input]: undefined }), [story])
  assert.deepEqual(compare({}), [input])
  assert.throws(() => compare({ [input]: 'export const =' }), SyntaxError)
  assert.deepEqual(compare({}), [])
})

test('documentation follows public names and direct runtime imports only', () => {
  const { parts } = inspectTree({
    [ds + '/index.ts']: "export { Input, Textarea as Multiline } from './components/forms/Input/Input.jsx'",
    [atom + '/Input.stories.jsx']: "import '../Field/Field'; export default { title: 'Atoms/Forms/Input', id: 'input-old' }",
  })
  assert.deepEqual(parts['Atoms/Forms/Input'], {
    id: 'input-old', exports: ['Input', 'Multiline'], uses: [], usedBy: ['Atoms/Forms/Toggle', 'Molecules/Forms/Field'],
  })
  assert.deepEqual(parts['Templates/Frame'].uses, ['Molecules/Forms/Field'])
  assert.match(check({ [atom + '/nested/helper.js']: "import '../../Field/Field'" })[0], /Atoms cannot import Molecules/)
})

test('docs lead with the nearest layer when a template also imports an atom', () => {
  const { parts } = inspectTree({
    [template + '/Frame.jsx']: "import '../../components/forms/Input/Input'; import '../../components/forms/Field/Field'",
  })
  assert.deepEqual(parts['Templates/Frame'].uses, ['Molecules/Forms/Field', 'Atoms/Forms/Input'])
})

test('composition can use lower layers and acyclic peers', () => assert.deepEqual(check(), []))
test('re-exports and lazy imports cannot point upward', () => {
  for (const code of ["export * from '../Field/Field.jsx'", "const f = () => import('../Field/Field')"]) {
    assert.match(check({ [atom + '/Input.jsx']: code })[0], /Atoms cannot import Molecules/)
  }
})
test('entry and peer cycles cannot bypass dependency direction', () => {
  assert.match(check({ [atom + '/Input.jsx']: "import '../../..'" })[0], /public entry/)
  assert.match(check({ [atom + '/Input.jsx']: "import '../Toggle/Toggle'" })[0], /Circular dependency/)
})
test('a missing or unclassified story cannot hide an implementation', () => {
  assert.match(check({ [molecule + '/Field.stories.jsx']: "export default { title: 'Forms/Field' }" })[0], /Declare a single layer/)
  assert.match(check({ [template + '/Frame.stories.jsx']: "export default { title: 'Atoms/Frame' }" })[0], /Templates belong/)
})

test('title is declared by story metadata, not an example, comment or nested arg', () => {
  const source = "// title: 'Atoms/Foo'\nexport default { args: { title: 'Atoms/Foo' }, title: 'Molecules/Forms/Field' }"
  assert.equal(inspectModule(source).storyTitle, 'Molecules/Forms/Field')
  assert.match(check({ [molecule + '/Field.stories.jsx']: source.replace(", title: 'Molecules/Forms/Field'", '') })[0], /Declare a single layer/)
})

test('aliases, template literals, require and missing modules are inspected', () => {
  const ui = atom + '/Input.jsx'
  for (const code of [
    "import '/src/design-system/components/forms/Field/Field.jsx'",
    "require('@/design-system/components/forms/Field/Field.jsx')",
    "import(`../Field/Field.jsx`)",
  ]) assert.match(check({ [ui]: code })[0], /Atoms cannot import Molecules/)
  assert.match(check({ [ui]: 'import(path)' })[0], /literal import/)
  assert.match(check({ [ui]: "import './gone'" })[0], /No module found/)
  assert.equal(localPath(ui, '@/lib/store.ts', '/src'), '/src/lib/store.ts')
  assert.equal(localPath(ui, 'react', '/src'), undefined)
})

test('native text editing and copied control classes cannot bypass shared UI', () => {
  const { controls } = inspectModule(`<>
    <textarea /><input type="email" /><button className={'btn ' + variant} />
    <span className={on ? 'chip' : 'label'} /><div className={\`panel \$\{kind\}\`} />
    <input type="file" /><input type={'color'} /><input type="range" />
    <Row /><Button /><div className="row-detail" />{'<input />'}
  </>`)
  assert.deepEqual(controls.map(c => c.component), ['Textarea', 'Input', 'Button', 'Chip', 'Panel'])
})

test('every part has one example that can be copied from its public API', () => {
  const title = 'Atoms/Forms/Input'
  const check = entries => {
    const catalog = { [title]: { exports: ['Input', 'Textarea'] } }
    attachExamples(catalog, new Map(entries))
    return catalog[title].example
  }
  const source = "import { Textarea } from '../../src/design-system'; export default () => <Textarea />"
  const entry = ['Input.jsx', source]
  assert.equal(check([entry]), 'Input.jsx')
  assert.throws(() => check([]), /Found 0/)
  assert.throws(() => check([entry, ['Textarea.jsx', source]]), /Found 2/)
  assert.throws(() => check([entry, ['Other.jsx', source]]), /Unmatched examples/)
  assert.throws(() => check([['Input.jsx', source.replace('Textarea', 'Button')]]), /must import a public part/)
  assert.throws(() => check([['Input.jsx', "import { fn } from 'storybook/test'; " + source]]), /usable from a page/)
})

test('a TypeScript part and its story are read like JavaScript ones', () => {
  const typed = "import type { Meta } from '@storybook/react-vite'\nimport { Input } from './Input.tsx'\nconst meta = { title: 'Atoms/Forms/Input', id: 'input', component: Input } satisfies Meta<typeof Input>\nexport default meta"
  assert.equal(inspectModule(typed, 'Input.stories.tsx').storyTitle, 'Atoms/Forms/Input')
  assert.equal(inspectModule(typed, 'Input.stories.tsx').storyId, 'input')
  assert.equal(inspectModule("export default { title: 'Atoms/Forms/Input' } as const", 'Input.stories.ts').storyTitle, 'Atoms/Forms/Input')
  const { issues, parts } = inspectTree({
    [atom + '/Input.jsx']: undefined,
    [atom + '/Input.stories.jsx']: undefined,
    [atom + '/Input.tsx']: 'export const Input = ({ size }: { size: number }) => <input size={size} />',
    [atom + '/Input.stories.tsx']: typed,
    [molecule + '/Field.jsx']: "import { Input } from '../Input/Input.tsx'",
    [peer + '/Toggle.jsx']: "import { Input } from '../Input/Input.tsx'",
  })
  assert.deepEqual(issues, [])
  assert.deepEqual(parts['Atoms/Forms/Input'].usedBy, ['Atoms/Forms/Toggle', 'Molecules/Forms/Field'])
})

test('a type export is not a part', () => {
  const { reexports } = inspectModule("export { Tree } from './Tree.tsx'\nexport type { TreeItem } from './Tree.tsx'\n", 'index.ts')
  assert.deepEqual(reexports.map(each => each.names), [['Tree']])
})
