import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { buildArgs } from '../agents.mjs'
import { skillsLeftOut, skillsOff } from '../turn-skills.mjs'
import { calls } from './fake-agents.mjs'
import { setup, withEnv } from './harness.mjs'

const { samples: SAMPLES } = JSON.parse(readFileSync(new URL('../fixtures/skill-names.json', import.meta.url), 'utf8'))
const POSIX = { skip: process.platform === 'win32' && 'Folders are closed in another way on Windows' }

function computer(t) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'legan-skills-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const [home, codexHome, work] = ['home', 'home/.codex', 'home/.legan/tasks/one'].map(name => join(dir, name))
  for (const folder of [codexHome, work]) mkdirSync(folder, { recursive: true })
  const skill = (path, name) => {
    const file = join(dir, path, 'SKILL.md')
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, `---\nname: ${name}\ndescription: d\n---\nText\n`)
    return file
  }
  return { dir, work, skill, look: { whose: { home, codexHome } } }
}

const SIGNED = /\$[\w:-]/
const pathOff = path => `{path=${JSON.stringify(path)},enabled=false}`
const nameOff = name => `{name=${JSON.stringify(name)},enabled=false}`

test('every skill of the computer and every name of the request is off, also what comes with Codex', async t => {
  const { work, skill, look } = computer(t)
  const files = ['home/.codex/skills/a', 'home/.codex/skills/.system/creator', 'home/.agents/skills/deep/b', 'home/.legan/tasks/one/.agents/skills/c'].map(path => skill(path, 'x'))
  const { settings: [setting], prompt, note, missed } = await skillsOff(work, 'Read $later and $creator', look)
  assert.equal(prompt, 'Read $later and $creator')
  for (const file of files) assert.ok(setting.includes(pathOff(file)), file)
  for (const name of ['later', 'creator']) assert.ok(setting.includes(nameOff(name)), name)
  assert.deepEqual([note, missed], ['', null])
})

test('every text that starts a skill in Codex names it in the list, by its name or its place', async t => {
  const { work, skill, look } = computer(t)
  const file = skill('home/.codex/skills/invoice', 'invoice')
  for (const { text, starts } of SAMPLES) {
    const { settings: [setting] } = await skillsOff(work, text.replaceAll('NAME', 'invoice').replaceAll('PATH', file), { ...look, most: 0 })
    if (starts) assert.ok(setting.includes(text.includes('$NAME') ? nameOff('invoice') : pathOff(file)), text)
  }
})

test('a folder that can’t be read leaves the rest of the list and the names of the request', { skip: POSIX.skip || (process.getuid?.() === 0 && 'Root reads every folder') }, async t => {
  const { dir, work, skill, look } = computer(t)
  const [open, shut] = [skill('home/.codex/skills/a', 'a'), skill('home/.agents/skills/shut/b', 'b')]
  chmodSync(join(dir, 'home/.agents/skills/shut'), 0)
  const [one, unclear] = await Promise.all([skillsOff(work, `Use $b and [$c](${shut})`, { ...look, named: ['b'] }), skillsOff(work, 'Use [$c](skill://somewhere) for $5', look)]).finally(() => chmodSync(join(dir, 'home/.agents/skills/shut'), 0o700))
  const { settings: [setting], note, missed } = one
  for (const entry of [pathOff(open), pathOff(shut), nameOff('b'), nameOff('c')]) assert.ok(setting.includes(entry), entry)
  assert.match(missed, /EACCES/)
  assert.match(note, /The person named a skill in this request: b\./)
  assert.doesNotMatch(note, SIGNED)
  assert.match(unclear.prompt, /^Use \[\$ c\]\(skill:\/\/somewhere\) for \$ 5\n\n\[Legan wrote a space after each \$ /)
})

test('too many skills for one list leave the names and links of the request', async t => {
  const { work, skill, look } = computer(t)
  const long = Array.from({ length: 5 }, (_, i) => `${i}${'x'.repeat(180)}`).join('/')
  const files = Array.from({ length: 130 }, (_, i) => skill(`home/.codex/skills/${long}/${i}`, `s${i}`))
  const { settings: [setting], missed } = await skillsOff(work, `Use $s1 and [$x](${files[2]})`, look)
  assert.match(missed, /too many skills/)
  assert.deepEqual(setting, `skills.config=[${pathOff(files[2])},${nameOff('s1')},${nameOff('x')}]`)
  const many = await skillsOff(work, Array.from({ length: 20_000 }, (_, i) => `$name${i}`).join(' '), look)
  assert.deepEqual([many.settings, many.prompt.startsWith('$ name0 $ name1 '), /\$[\w:-]/.test(many.prompt)], [['skills.config=[]'], true, false])
})

test('a request that no list can cover reaches Codex without one name, also with what Legan adds', async t => {
  const { work, skill, look } = computer(t)
  const file = skill('home/.codex/skills/invoice', 'invoice')
  const asked = `${Array.from({ length: 20_000 }, (_, i) => `$name${i}`).join(' ')}\nUse $invoice, [$other](${file}) and $$invoice`
  for (const everyFile of [false, true]) {
    const { settings, prompt, note, unread } = await skillsOff(work, asked, { ...look, named: ['invoice'], everyFile })
    assert.deepEqual([settings, unread], [[`skills.config=[${pathOff(file)}]`], null])
    assert.match(note, /The person named a skill in this request: invoice\. Legan left all skills out/)
    assert.doesNotMatch(prompt + note, SIGNED)
  }
  const { settings: [covered], prompt, note } = await skillsOff(work, 'Use $invoice for $other', { ...look, named: ['invoice'] })
  for (const [, name] of (prompt + note).matchAll(/\$([\w:-]+)/g)) assert.ok(covered.includes(nameOff(name)), name)
  assert.match(note, /: invoice\./)
  assert.doesNotMatch(note, SIGNED)
})

test('no text of a request can break the list', async t => {
  const { work, look } = computer(t)
  for (const path of ['relative/SKILL.md', '/a\u007fb/SKILL.md', '/a\nb/SKILL.md', '/a\ud800/SKILL.md', '../SKILL.md', 'skill://', '']) {
    const { settings } = await skillsOff(work, `[$x](${path})`, look)
    assert.deepEqual(settings, [`skills.config=[${nameOff('x')}]`], JSON.stringify(path))
  }
})

test('only a skill that the person named and has is said to be left out', async t => {
  const { work, skill, look } = computer(t)
  skill('home/.codex/skills/folder', 'invoice')
  skill('home/.codex/skills/prices', 'prices')
  const noteFor = async named => (await skillsOff(work, 'Use $invoice and $prices for $5', { ...look, named })).note
  assert.match(await noteFor(['invoice', '5']), /The person named a skill in this request: invoice\. Legan left all skills out of this turn/)
  assert.match(await noteFor(['prices', 'invoice']), /skills in this request: prices, invoice\./)
  assert.deepEqual([await noteFor([]), await noteFor(['5'])], ['', ''])
})

test('only a clear word of the server leaves skills on', () => {
  const cases = [
    [{ mode: 'work', noSkills: false }, null], [{ mode: 'work' }, []], [{}, []], [{ mode: 'work', noSkills: [] }, []], [{ mode: 'work', noSkills: ['a', 5, 'b c', 'd'.repeat(300), 'plugin:e'] }, ['a', 'plugin:e']],
    ...['outside', 'chat', undefined].map(mode => [{ mode, noSkills: false }, []]), [{ mode: 'work', ask: 'fork', noSkills: false }, []], ...['all', '', null, 0, true, {}].map(noSkills => [{ mode: 'work', noSkills }, []]),
  ]
  for (const [spec, expected] of cases) assert.deepEqual(skillsLeftOut(spec), expected, JSON.stringify(spec))
})

test('a build with Codex carries the list', () => {
  const args = buildArgs({ agent: 'codex', model: null, commands: true, folder: tmpdir(), skills: ['skills.config=[]'] })
  assert.equal(args[args.indexOf('skills.config=[]') - 1], '-c')
})

test('a turn that Legan marks starts without skills, and one it marks as the person’s own keeps them', async t => {
  const { backend, start, dir } = await setup(t)
  const home = join(dir, 'codex-home')
  withEnv(t, { CODEX_HOME: home })
  mkdirSync(join(home, 'skills/invoice'), { recursive: true })
  writeFileSync(join(home, 'skills/invoice/SKILL.md'), '---\nname: invoice\n---\n')
  start()
  const turn = async spec => {
    const run = backend.queueRun({ folder: 'chat-1', agent: 'codex', model: null, prompt: 'Use $invoice', mode: 'work', ...spec })
    await backend.settled(run.id)
    const ended = backend.events(run.id).at(-1)
    assert.equal(ended.type, 'done', JSON.stringify(ended))
    return calls(dir, 'codex').at(-1).args.filter(arg => arg.startsWith('skills.'))
  }
  assert.deepEqual(await turn({ noSkills: false }), [])
  assert.equal((await turn({ noSkills: undefined })).length, 2, 'a server that says nothing')
  const [list, config] = await turn({ noSkills: ['invoice'] })
  assert.equal(list, 'skills.include_instructions=false')
  for (const one of [pathOff(join(realpathSync.native(home), 'skills/invoice/SKILL.md')), nameOff('invoice')]) assert.ok(config.includes(one), config)
})
