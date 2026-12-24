import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createIn, type ModuleId } from './paths.ts'

const modules: { id: ModuleId; create?: string; sections?: Record<string, string> }[] = [
  { id: 'home' }, { id: 'requirements', create: 'requirement' }, { id: 'tests', create: 'test case', sections: { runs: 'test run' } }, { id: 'settings' },
]

test('what C makes follows the open list, and a requirement where nothing is made', () => {
  assert.equal(createIn(modules, 'tests'), 'test case')
  assert.equal(createIn(modules, 'tests', 'runs'), 'test run')
  assert.equal(createIn(modules, 'tests', 'other'), 'test case')
  assert.equal(createIn(modules, 'home'), 'requirement')
  assert.equal(createIn(modules, 'settings', 'runs'), 'requirement')
})

const factory = join(import.meta.dirname, '..')
const taskSettings = (text: string): string[] => [...text.matchAll(/(?<!\.)\/settings(?![\w.-])[^'"`\s]*/g)].map(([found]) => found)

test('no part of the Factory leads to the task app’s settings, except its one row that says so', () => {
  const files = readdirSync(factory, { recursive: true, encoding: 'utf8' }).filter(name => /\.tsx?$/.test(name) && !/\.(test|stories)\.tsx?$/.test(name))
  assert.ok(files.length > 100, `${files.length} files were read`)
  assert.deepEqual(files.flatMap(name => taskSettings(readFileSync(join(factory, name), 'utf8')).map(found => `${name} ${found}`)), ['frame/paths.ts /settings/preferences'])
})

test('the check sees each way to write such an address, and not the Factory’s own', () => {
  const ways = ["to='/settings/agents'", 'navigate(`/settings/computer/${id}`)', '`${home}/settings/agents/computer`', "'https://task.legan.app/settings/computer'"]
  assert.deepEqual(ways.map(way => taskSettings(way).length), [1, 1, 1, 1])
  for (const own of ["import '../settings/settings.css'", "modulePath(project, 'settings', 'computers')", 'computersPath(project)']) assert.deepEqual(taskSettings(own), [], own)
})
