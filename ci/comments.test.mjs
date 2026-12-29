import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const envWithoutGitHookVars = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_') && k !== 'CI' && k !== 'GITHUB_ACTIONS' && k !== 'CI_ARTIFACTS_DIR'))

function check(files, extraEnv = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-comments-'))
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir, env: envWithoutGitHookVars })
    for (const [name, src] of Object.entries(files)) writeFileSync(join(dir, name), src)
    const r = spawnSync(process.execPath, [join(import.meta.dirname, 'comments.mjs')], { cwd: dir, env: { ...envWithoutGitHookVars, ...extraEnv }, encoding: 'utf8' })
    return { status: r.status, lines: r.stdout.trim().split('\n') }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const allowedOnly = {
  'tool.mjs': '#!/usr/bin/env node\nexport const a = 1 // eslint-disable-line no-unused-vars\n',
  'deploy.sh': '#!/bin/sh\necho "#kept" "a \\" #kept"\ngit log --format=\'%h #kept\'\n',
  'deploy.yml': 'name: deploy\n',
  'setup.ps1': "Write-Host '#kept' \"a #kept\"\n$x = @{ a = 1 }\n",
  'notes.constructor': 'not code\n',
}

test('fails and names every comment in every kind of code file, and nothing a tool needs', () => {
  const { status, lines } = check({
    ...allowedOnly,
    'page.css': '.a { color: red; }\n/* css note */\n.b { color: /* value note */ blue; content: "/* kept */"; }\n',
    'ci.yml': 'name: ci\n  # yml note\nrun: echo "#kept" # inline note\npurpose: The account\'s pack # apostrophe note\n',
    'run.mjs': 'export const b = 2\n// mjs note\n',
    'Row.jsx': 'export const Row = () => <div>{/* jsx note */}</div>\n',
    'seed.sql': "select 1;\n-- sql note\nselect 2; -- trailing note\nselect $$ -- kept $$, '-- kept';\n/* block note */\n",
    'index.html': '<p>hi</p>\n<!-- html note -->\n',
    'wrangler.jsonc': '{\n  "url": "https://kept", // trailing note\n  /* block note */ "b": 1\n}\n',
    'hooks.mjs': 'export const c = 3 // eslint-disable-line\nexport const d = 4 // oxlint-disable-line no-unused-vars -- reason\nexport const e = 5 // eslint-disable-line --\nexport const f = 6 // eslint-enable-next-line no-unused-vars\n',
    'start.sh': 'echo ok #! note\n',
    'install.ps1': "Write-Host ok # ps1 note\n<# block\nnote #>\n$y = 2\n",
  })
  const want = [
    'page.css:2  /* css note */', 'page.css:3  /* value note */',
    'ci.yml:2  # yml note', 'ci.yml:3  # inline note', 'ci.yml:4  # apostrophe note',
    'run.mjs:2  // mjs note', 'Row.jsx:1  /* jsx note */',
    'seed.sql:2  -- sql note', 'seed.sql:3  -- trailing note', 'seed.sql:5  /* block note */',
    'index.html:2  <!-- html note -->',
    'wrangler.jsonc:2  // trailing note', 'wrangler.jsonc:3  /* block note */',
    'hooks.mjs:1  // eslint-disable-line', 'hooks.mjs:2  // oxlint-disable-line no-unused-vars -- reason',
    'hooks.mjs:3  // eslint-disable-line --', 'hooks.mjs:4  // eslint-enable-next-line no-unused-vars',
    'start.sh:1  #! note',
    'install.ps1:1  # ps1 note', 'install.ps1:2  <# block note #>', 'install.ps1:3  #>',
  ]
  assert.equal(status, 1)
  assert.deepEqual(lines.slice(0, -1).sort(), [...want].sort())
  assert.match(lines.at(-1), /commit message/)
})

test('passes a repository whose only comments are tool directives and hashbangs', () => {
  const { status, lines } = check(allowedOnly)
  assert.equal(status, 0)
  assert.deepEqual(lines, ['No comments in 4 files.'])
})

test('Unicode before a comment preserves its text and line in each file', () => {
  const { status, lines } = check({
    'a.ts': "const text = 'Đỗ 🌍'\n// first\n",
    'b.tsx': "export const name = 'Tuấn' /* second */\n",
  })
  assert.equal(status, 1)
  assert.deepEqual(lines.slice(0, -1), ['a.ts:2  // first', 'b.tsx:1  /* second */'])
})

test('comment and import offsets survive subsequent reads of the parser buffer', async () => {
  const { commentSpans, specifiers } = await import('./parse.mjs')
  const src = "import x from './x'\n/* 🌏 */"
  const comments = commentSpans('x.ts', src)
  const imports = specifiers('x.ts', src)
  assert.deepEqual(commentSpans('clean.ts', 'export const x = 1'), [])
  assert.deepEqual(commentSpans('url.ts', "const url = 'https://site/'"), [])
  specifiers('y.ts', "export * from './longer'")
  assert.deepEqual(comments, [{ start: src.indexOf('/*'), end: src.length }])
  assert.deepEqual(imports, [{ start: src.indexOf("'./x'"), value: './x' }])
})

test('reuses local scan cache when LEGAN_REUSE_SCANS=1 and still catches newly added comments', () => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-comments-cache-'))
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir, env: envWithoutGitHookVars })
    writeFileSync(join(dir, 'a.ts'), 'export const a = 1\n')
    const run = () => spawnSync(process.execPath, [join(import.meta.dirname, 'comments.mjs')], { cwd: dir, env: { ...envWithoutGitHookVars, LEGAN_REUSE_SCANS: '1' }, encoding: 'utf8' })
    assert.equal(run().status, 0)
    assert.equal(existsSync(join(dir, '.git/legan-comments.json')), true)
    assert.equal(run().status, 0)
    writeFileSync(join(dir, 'a.ts'), 'export const a = 1\n// added\n')
    const failed = run()
    assert.equal(failed.status, 1)
    assert.match(failed.stdout, /a\.ts:2\s+\/\/ added/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('emits GitHub Actions inline annotations only when GITHUB_ACTIONS=true', () => {
  const local = check({ 'a.ts': 'export const a = 1\n// bad\n' })
  assert.equal(local.status, 1)
  assert.ok(!local.lines.some(l => l.startsWith('::error ')))

  const gha = check({ 'a.ts': 'export const a = 1\n// bad\n' }, { GITHUB_ACTIONS: 'true' })
  assert.equal(gha.status, 1)
  assert.ok(gha.lines.includes('::error file=a.ts,line=2,title=comments::Comment not allowed: // bad'))
})
