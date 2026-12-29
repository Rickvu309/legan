import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { ALLOWED, agentsIn, check, linesNamingSome } from './agent-names.mjs'
import { repo } from './fixtures/repo.mjs'

const LIST = readFileSync(new URL('../../server/src/platform/agents/agentList.ts', import.meta.url), 'utf8')
const AGENTS = agentsIn(LIST)
const PAGE = 'site/src/index.html'
const GUIDE = 'docs-site/content/docs/builds.mdx'
const TWO = 'Claude Code or Codex does the work.\n'
const THREE = 'Claude Code, Codex or Grok Build does the work.\n'
const files = repo({ [PAGE]: THREE, [GUIDE]: `Builds.\n\n${TWO}` })
after(files.cleanup)
const run = (allowed = [], agents = AGENTS) => check({ root: files.root, allowed, agents })
const quill = can => ({ ...AGENTS, quill: { ...AGENTS.grok, name: 'Quill', can: { ...AGENTS.grok.can, ...can } } })

test('the names and abilities come from the server’s list, and a list written in another way is not read as an empty one', () => {
  assert.deepEqual(Object.values(AGENTS).map(({ name, can }) => [name, can.documents, can.builds]), [['Claude Code', true, true], ['Codex', true, true], ['Grok Build', true, false]])
  for (const other of ['', LIST.replace('can: {', 'can: abilities({'), LIST.replace("name: 'Codex'", 'name: CODEX'), LIST.replace("'grok']", "'grok', 'quill']")]) assert.throws(() => agentsIn(other), /written in another way/)
})

test('a line about one agent or about all is fine, and one about some names those it leaves out', () => {
  assert.deepEqual(linesNamingSome(`The newest decks need Claude Code.\n${THREE}No agent here.\n${TWO}`, AGENTS).map(({ line, missing }) => [line, missing]), [[4, ['grok']]])
  assert.deepEqual(run(), [`${GUIDE}:3 names some agents and leaves out Grok Build.`])
})

test('an ability is a reason only while every agent left out lacks it', () => {
  assert.deepEqual(run([{ file: GUIDE, because: 'builds' }]), [])
  assert.deepEqual(run([{ file: 'docs-site/content/docs/', says: 'does the work', because: 'builds' }]), [])
  assert.deepEqual(run([{ file: GUIDE, because: 'documents' }]), [`${GUIDE}:3 names some agents and leaves out Grok Build.`])
  assert.deepEqual(run([{ file: GUIDE, because: 'a reason in words alone' }]).length, 1)
})

test('a reason that no line needs any more is told', () => {
  const [found] = run([{ file: GUIDE, because: 'builds' }, { file: PAGE, says: 'does the work', without: ['grok'], because: 'words' }])
  assert.equal(found, `ci/checks/agent-names.mjs allows a line in ${PAGE} with “does the work”, and no line there needs it.`)
})

test('a fourth agent is asked for wherever it is missing, except where it can’t do the work', () => {
  const builds = [{ file: GUIDE, because: 'builds' }]
  const words = [{ file: GUIDE, without: ['grok'], because: 'words' }]
  assert.deepEqual(run(builds, quill({ builds: false })), [`${PAGE}:1 names some agents and leaves out Quill.`])
  assert.deepEqual(run(builds, quill({ builds: true })), [`${GUIDE}:3 names some agents and leaves out Grok Build and Quill.`, `${PAGE}:1 names some agents and leaves out Quill.`])
  assert.equal(run(words, quill()).length, 2)
})

test('tests, stories and the changelog may name any agents', t => {
  const left = repo(Object.fromEntries(['app/src/a.test.ts', 'app/src/A.stories.tsx', 'server/src/testing/a.ts', 'docs-site/content/docs/resources/changelog.mdx', 'app/src/agents.ts'].map(file => [file, TWO])))
  t.after(left.cleanup)
  assert.deepEqual(check({ root: left.root, allowed: [], agents: AGENTS }), ['app/src/agents.ts:1 names some agents and leaves out Grok Build.'])
})

test('every reason is an ability of the list or says which agents it is about', () => {
  for (const { file, says, because, without } of ALLOWED) {
    assert.ok(without ? without.every(id => id in AGENTS) && because.includes(' ') : because in AGENTS.claude.can, `${file} ${says ?? ''}`)
  }
})
