import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { legan } from '../home.mjs'
import { startAgent } from '../proxy-agent.mjs'
import { namesOwnSkill } from '../skills.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { withEnv } from './harness.mjs'

const POSIX = { skip: process.platform === 'win32' && 'Legan builds on Linux and macOS' }

function computer(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-skills-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  withEnv(t, { HOME: dir, CODEX_HOME: join(dir, 'codex') })
  const put = (path, text) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text) }
  const skill = (folder, name) => put(join(folder, 'SKILL.md'), `---\n${name === undefined ? '' : `name: ${name}\n`}description: d\n---\nText\n`)
  return { dir, put, skill }
}

const named = async requests => (await Promise.all(requests.map(async request => await namesOwnSkill(request) ? [request] : []))).flat()

test('the check compares names', POSIX, async t => {
  const { dir, put, skill } = computer(t)
  skill('codex/skills/a', 'invoices')
  skill('.agents/skills/b', 'reports')
  skill('.agents/skills/group/deep/c', 'nested')
  skill('elsewhere/d', 'linked')
  symlinkSync(join(dir, 'elsewhere/d'), join(dir, 'codex/skills/d'))
  symlinkSync(join(dir, 'codex/skills'), join(dir, 'codex/skills/round'))
  skill('codex/skills/no-name')
  skill('codex/skills/e', '"quoted"')
  skill('codex/skills/f', 'team:under_score # why')
  put('codex/skills/g/SKILL.md', '---\r\nname: windows\r\ndescription: d\r\n---\r\n')
  skill('codex/skills/.system/h', 'comes-with-codex')
  const yes = ['$invoices', 'Use $reports.', '($nested)', '`$linked`', 'x$no-name', '$quoted’s', '$team:under_score', '$windows/x', '$$invoices', '$invoices: do it', '```\n$invoices\n```', '$HOME and $invoices']
  assert.deepEqual(await named(yes), yes)
  const no = ['invoices', '$Invoices', '$INVOICES', '$a', '$g', '$invoices-more', '$my_invoices', '${invoices}', '$ invoices', '@invoices', '$comes-with-codex', '$HOME', '$PATH/bin', '$5', 'It costs $5 or $12.50', '$', '']
  assert.deepEqual(await named(no), [])
})

test('the check reads links', POSIX, async t => {
  computer(t)
  const yes = ['[$x](/a/SKILL.md)', '[$x](~/.agents/skills/a/SKILL.md)', '[$x](skill:///a/SKILL.md)', '[$x](skill://a)', '[$x]\n( /a/SKILL.md )', '![$x](/a//SKILL.md)', '[$x](/a/skill.md)', '[$5](/a/SKILL.md']
  assert.deepEqual(await named(yes), yes)
  assert.deepEqual(await named(['[$5](https://legan.app/pricing)', '[x](/a/SKILL.md)', 'See /a/SKILL.md', '[$x] and (SKILL.md)']), [])
  const started = performance.now()
  await named(['[$x]('.repeat(40_000), '[$'.repeat(100_000), `[$x]${' '.repeat(200_000)}`, '$a'.repeat(100_000)])
  assert.ok(performance.now() - started < 5000)
})

test('the check stays careful when a name isn’t clear', POSIX, async t => {
  const { skill, put } = computer(t)
  for (const name of ['>-\n  folded', '"esc\\u0061ped"', '', 'one\nname: two']) {
    skill('codex/skills/a', name)
    assert.deepEqual(await named(['$anything', '$HOME and $5', 'plain words']), ['$anything'], name)
  }
  put('codex/skills/a/SKILL.md', '---\n{name: flow, description: d}\n---\n')
  assert.deepEqual(await named(['$flow', '$HOME']), ['$flow'])
})

test('a build on another account keeps to its limits', POSIX, async t => {
  const { dir, put, skill } = computer(t)
  const ran = join(dir, 'ran')
  const codex = fakeAgent(dir, 'codex-program', `if (process.argv[2] === 'sandbox') { if (!process.argv.at(-1).includes('.legan-check-')) process.exit(1); process.stdout.write('shown'); process.exit(0) }
require('node:fs').writeFileSync(${JSON.stringify(ran)}, require('node:fs').readFileSync(0))`)
  mkdirSync(join(dir, 'work'))
  const start = async prompt => {
    rmSync(ran, { force: true })
    const { exited } = await startAgent({ agent: 'codex', model: null, prompt: Buffer.from(prompt), work: join(dir, 'work'), home: legan(join(dir, 'home')), commands: { codex }, stallMs: 1000, graceMs: 200, onKept() {} })
    await exited
  }
  const refused = why => error => {
    assert.equal(error.reason, 'sandbox_unavailable')
    assert.match(error.message, why)
    assert.ok(!error.message.includes(dir) && !error.message.includes('invoices'))
    assert.equal(existsSync(ran), false)
    return true
  }
  skill('codex/skills/a', 'invoices')
  await assert.rejects(start('Use $invoices'), refused(/uses no personal skills of that computer/))
  await start('Print $HOME, it costs $5')
  assert.equal(readFileSync(ran, 'utf8'), 'Print $HOME, it costs $5')
  await start(Buffer.from('\uFEFFUse $invoices', 'utf16le'))
  assert.equal(readFileSync(ran).subarray(0, 3).toString('hex'), 'efbfbd')
  rmSync(join(dir, 'codex/skills'), { recursive: true })
  put('codex/skills', 'not a folder')
  await start('Use $invoices')
  rmSync(join(dir, 'codex/skills'))
  symlinkSync(join(dir, 'codex/skills'), join(dir, 'codex/skills'))
  await assert.rejects(start('Build'), refused(/can’t be read, so nothing was run there/))
})
