import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { readFactorySpec, readSpec, readTable, resolveLooks } from '../../../app/scripts/linear-roles.mjs'

const scripts = resolve(import.meta.dirname, '../../../app/scripts')

const STORIES = {
  'checks-kept--leaves': `
    localStorage.setItem('legan.split.story', '420')
    sessionStorage.setItem('legan.story', 'left')
    addEventListener('pagehide', () => localStorage.setItem('legan.drafts.story', 'left on the way out'))`,
  'checks-kept--starts-empty': `
    if (atStart.length) throw new Error('kept from an earlier story: ' + atStart.join(', '))`,
  'checks-kept--keeps-its-own': `
    if (!inFrame) {
      localStorage.setItem('legan.own', 'set on purpose')
      const frame = document.createElement('iframe')
      frame.title = 'Framed story'
      const loaded = new Promise(done => { frame.onload = done })
      frame.src = location.href + '&framed'
      document.getElementById('storybook-root').append(frame)
      await loaded
      if (localStorage.getItem('legan.own') !== 'set on purpose') throw new Error('a frame in the story emptied what the story had set')
    }`,
  'checks-kept--keeps-over-a-reload': `
    if (atStart.includes('legan.reloads')) return
    if (performance.getEntriesByType('navigation')[0].type === 'reload') throw new Error('a reload emptied what the story had set')
    sessionStorage.setItem('legan.reloads', '1')
    location.reload()
    await new Promise(() => {})`,
}

const FRAME = `<!doctype html><html lang="en"><title>Stories</title><body class="sb-show-main"><div id="storybook-root"><p>Story</p></div><script>
const atStart = [...Object.keys(localStorage), ...Object.keys(sessionStorage)]
const inFrame = window !== top
const id = new URLSearchParams(location.search).get('id')
const heard = { setGlobals: [{ globals: { a11y: { manual: true } } }] }
const hearing = {}
const channel = { sender: 'here', last: name => heard[name], on: (name, hear) => { (hearing[name] ??= []).push(hear) } }
const say = (name, word) => {
  heard[name] = [word]
  for (const hear of hearing[name] ?? []) hear.call({ from: channel.sender }, word)
}
window.__STORYBOOK_ADDONS_CHANNEL__ = channel
const stories = {${Object.entries(STORIES).map(([id, body]) => `${JSON.stringify(id)}: async () => {${body}\n}`).join(',\n')}}
stories[id]().then(() => say('storyRendered', id), error => say('playFunctionThrewException', { message: error.message }))
</script></body></html>`

async function standIn(t) {
  const root = mkdtempSync(join(tmpdir(), 'legan-story-storage-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const looks = resolveLooks(await readSpec(), await readFactorySpec(), await readTable())
  const roles = Object.values(looks).flatMap(look => look.roles)
  const ids = [...new Set([...Object.keys(STORIES), ...roles.map(role => role.witness)])]
  const entries = Object.fromEntries(ids.map(id => [id, { id, type: 'story', name: id, title: 'Checks/Kept', importPath: './src/Kept.stories.tsx' }]))
  writeFileSync(join(root, 'index.json'), JSON.stringify({ v: 5, entries }))
  writeFileSync(join(root, 'iframe.html'), FRAME)
  return root
}

const run = (script, args) => new Promise(done => {
  const { LEGAN_STORIES, GITHUB_STEP_SUMMARY, CI_ARTIFACTS_DIR, LEGAN_SHAKY_FILE, ...env } = process.env
  execFile(process.execPath, [join(scripts, script), ...args], { env: { ...env, ONLY: '^checks-kept--' } }, (error, stdout, stderr) => done({ code: error?.code ?? 0, said: stdout + stderr }))
})

async function startsEmpty(t, lane, script, ...args) {
  const { code, said } = await run(script, [await standIn(t), '--concurrency', '1', ...args])
  assert.match(said, new RegExp(`${lane}: ran 4 of 4`))
  assert.doesNotMatch(said, /kept from an earlier story|emptied what|timed out|to the stories lane/)
  assert.equal(code, 0, said)
}

test('a story in the stories lane starts with empty storage and keeps what it sets', t => startsEmpty(t, 'stories', 'check-stories.mjs', '--only', '^checks-kept--'))

test('a story in the a11y lane starts with empty storage and keeps what it sets', t => startsEmpty(t, 'a11y', 'check-stories.mjs', '--a11y', '--only', '^checks-kept--'))

test('a story in the parity lane starts with empty storage and keeps what it sets', t => startsEmpty(t, 'parity', 'check-linear-parity.mjs'))
