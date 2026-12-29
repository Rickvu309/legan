import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { answerTo, grokRefusal } from '../grok-guard.mjs'

const UNIX = { skip: process.platform === 'win32' }
const GUARD = join(import.meta.dirname, '../grok-guard.mjs')

function computer(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-grok-guard-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const at = path => join(dir, path)
  const put = (path, text = 'made up') => { mkdirSync(join(at(path), '..'), { recursive: true }); writeFileSync(at(path), text); return at(path) }
  for (const path of ['work/a.txt', 'work/sub/b.txt', 'given/c.txt', 'outside/s.txt', 'work-beside/d.txt', 'me/.grok/auth.json', 'kept/auth.json', 'kept/other.txt', 'legan/grok/config.toml']) put(path)
  symlinkSync(at('outside'), at('work/linkdir'))
  symlinkSync(at('outside/s.txt'), at('work/link.txt'))
  symlinkSync(at('outside/not-there.txt'), at('work/nowhere.txt'))
  symlinkSync('a.txt', at('work/in.txt'))
  symlinkSync('round.txt', at('work/round.txt'))
  const limits = { folder: at('work'), reads: [at('given')], writes: true, web: false, signed: false, tools: [], closed: [], never: [at('me/.grok'), at('legan/grok')], signIn: at('kept/auth.json') }
  const says = (tool, input, more) => grokRefusal({ tool, input, limits: { ...limits, ...more } })
  return { dir, at, put, limits, says }
}
const allowed = (said, why) => assert.equal(said, null, why)
const refused = (said, why) => { assert.equal(typeof said, 'string', why); assert.match(said, /^[A-Z].*\.$/, why) }
const EDIT = { old_string: 'a', new_string: 'b' }

const reaching = {
  read_file: path => ({ target_file: path }), search_replace: path => ({ file_path: path, ...EDIT }), write: path => ({ file_path: path, content: 'x' }),
  list_dir: path => ({ target_directory: path }), grep: path => ({ pattern: 'x', path }),
}

test('Grok Build uses only the tools that Legan names', UNIX, t => {
  const { says } = computer(t)
  for (const [tool, input] of [...Object.entries(reaching).map(([tool, of]) => [tool, of('a.txt')]), ['todo_write', { todos: [{ id: '1', content: 'a', status: 'pending' }], merge: true }]]) allowed(says(tool, input), tool)
  for (const tool of ['Read', 'read', 'READ_FILE', 'read_file ', 'read_files', 'hashline_read', 'hashline_edit', 'Delete', 'run_terminal_command', 'web_fetch', 'spawn_subagent', 'image_gen', 'image_edit', 'image_to_video', 'reference_to_video', 'toString', '__proto__', 'constructor', '', undefined, null, 4, ['read_file']]) refused(says(tool, { target_file: 'a.txt' }), String(tool))
})

test('the web only when the run may use it', UNIX, t => {
  const { says } = computer(t)
  for (const input of [{ query: 'x' }, { query: 'x', allowed_domains: ['example.com'] }, { query: 'x', allowed_domains: null }]) {
    refused(says('web_search', input))
    allowed(says('web_search', input, { web: true }))
  }
  refused(says('web_search', { query: 'x', folder: '/' }, { web: true }))
  refused(says('web_search', { query: 'x' }, { web: 'yes' }))
})

test('only the tools of Legan that this run was given', UNIX, t => {
  const { says } = computer(t)
  const tools = ['legan__airdesign_execute']
  const call = name => ({ tool_name: name, tool_input: { code: 'x', anything: ['/etc'] } })
  allowed(says('search_tool', { query: 'slides', limit: 3 }, { tools }))
  for (const tool of ['use_tool', 'legan__airdesign_execute']) allowed(says(tool, call('legan__airdesign_execute'), { tools }))
  refused(says('search_tool', { query: 'slides' }))
  refused(says('legan__airdesign_execute', call('legan__airdesign_execute')))
  for (const name of ['other__airdesign_execute', 'legan__other', 'legan_airdesign_execute', 'read_file']) for (const tool of ['use_tool', name]) refused(says(tool, call(name), { tools }), `${tool} ${name}`)
  refused(says('other__tool', call('other__tool'), { tools: ['other__tool'] }), 'a tool that is not of Legan')
  refused(says('legan__airdesign_execute', call('legan__other'), { tools: [...tools, 'legan__other'] }), 'two names')
  refused(says('legan__airdesign_execute', { code: 'x' }, { tools }), 'another form')
})

test('a missing or unexpected field is refused', UNIX, t => {
  const { says } = computer(t)
  for (const [tool, input] of [
    ['read_file', {}], ['read_file', { path: 'a.txt' }], ['read_file', { target_file: 'a.txt', file_path: 'a.txt' }], ['read_file', { target_file: ['a.txt'] }], ['read_file', { target_file: null }], ['read_file', { target_file: 'a.txt', offset: '1' }],
    ['write', { file_path: 'a.txt' }], ['write', { file_path: 'a.txt', contents: 'x' }], ['search_replace', { file_path: 'a.txt', old_string: 'a' }], ['search_replace', { file_path: 'a.txt', ...EDIT, replace_all: 'no' }],
    ['grep', {}], ['grep', { pattern: 'x', include: '*' }], ['grep', { pattern: 'x', '-i': 1 }], ['grep', { pattern: 'x', type: 'txt --follow' }], ['list_dir', { path: '.' }], ['todo_write', {}], ['todo_write', { todos: 'a' }],
    ['read_file', null], ['read_file', []], ['read_file', 'a.txt'], ['read_file', undefined],
  ]) refused(says(tool, input), `${tool} ${JSON.stringify(input)}`)
  allowed(says('grep', { pattern: '../x', path: null, glob: null, type: null, '-A': 2, '-B': 2, '-C': 2, '-i': true, '-n': true, head_limit: 5, multiline: false, output_mode: 'content' }))
  allowed(says('read_file', { target_file: 'a.txt', offset: 3, limit: 5, pages: null, format: 'text' }))
})

test('reads stay in the folder of the run and its given places, also through links', UNIX, t => {
  const { at, says } = computer(t)
  for (const tool of ['read_file', 'list_dir', 'grep']) {
    for (const path of ['a.txt', './a.txt', 'sub/b.txt', 'sub/', 'in.txt', at('work'), at('work/a.txt'), at('given'), at('given/c.txt'), 'not-yet.txt', 'a..b.txt', 'a%b.txt', 'with space.txt', 'sub/$page.tsx', 'sub/@types/a.ts', '.env']) allowed(says(tool, reaching[tool](path)), `${tool} ${path}`)
    for (const path of ['/', '/etc/passwd', at('outside/s.txt'), at('work-beside/d.txt'), at('.'), 'linkdir', 'linkdir/s.txt', 'linkdir/new.txt', 'link.txt', 'nowhere.txt', at('given/../outside/s.txt'), '../outside/s.txt', '..', 'sub/..', 'sub/../a.txt', 'x/../../outside/s.txt', '..\\outside\\s.txt']) refused(says(tool, reaching[tool](path)), `${tool} ${path}`)
  }
})

test('writes stay in the folder of the run, and only when it may write', UNIX, t => {
  const { at, says } = computer(t)
  for (const tool of ['write', 'search_replace']) {
    for (const path of ['a.txt', 'new/deep/x.txt', 'in.txt', at('work/new.txt')]) {
      allowed(says(tool, reaching[tool](path)), `${tool} ${path}`)
      refused(says(tool, reaching[tool](path), { writes: false }), `${tool} ${path}, read only`)
    }
    for (const path of ['', at('given/c.txt'), at('given/new.txt'), at('outside/new.txt'), 'linkdir/new.txt', 'link.txt', 'nowhere.txt', '../new.txt']) refused(says(tool, reaching[tool](path)), `${tool} ${path}`)
  }
})

test('settings of programs in the folder are read and not written', UNIX, t => {
  const { at, says } = computer(t)
  mkdirSync(at('work/.git/hooks'), { recursive: true })
  symlinkSync(at('work/.git'), at('work/way'))
  symlinkSync(at('work/.bashrc'), at('work/start.txt'))
  const kept = [
    '.git', '.git/config', '.git/hooks/pre-commit', '.GIT/config', 'sub/.git/config', '.mcp.json', '.claude/settings.json', '.claude/settings.local.json', '.grok/config.toml', '.grok/requirements.toml', '.grok/managed_config.toml', '.grok/sandbox.toml', '.grok/hooks/h.json', '.cursor/hooks.json',
    '.bashrc', '.Bashrc', 'sub/.bashrc', '.bash_profile', '.bash_login', '.bash_logout', '.profile', '.zshrc', '.zshenv', '.zprofile', '.zlogin', '.kshrc', '.cshrc', '.inputrc', '.xprofile', '.ssh/config',
  ]
  const open = ['.legan-check.md', '.legan-check-deck.md', '.gitignore', '.gitattributes', '.github/workflows/a.yml', '.env', '.vscode/settings.json', '.cursor/rules/a.mdc', '.claude/notes.md', '.grok/skills/x/SKILL.md', 'AGENTS.md', 'git/config', 'settings.json', 'bashrc.md', '.bashrc.md']
  for (const tool of ['write', 'search_replace']) {
    for (const path of [...kept, 'way/config', 'start.txt']) refused(says(tool, reaching[tool](path)), `${tool} ${path}`)
    for (const path of open) allowed(says(tool, reaching[tool](path)), `${tool} ${path}`)
  }
  for (const path of [...kept, ...open]) allowed(says('read_file', { target_file: path }), path)
})

test('a path is taken only in its plain form', UNIX, t => {
  const { at, says } = computer(t)
  const wraps = [' ', '\t', '\n', '\r\n', '\u00a0', '\u200b', '\ufeff', '\u2028', '"', '\'', '`', '\u201c', '\u2019', '\u00ab']
  const forms = path => [...wraps.flatMap(one => [`${one}${path}`, `${path}${one}`, `${one}${path}${one}`]), `~/${path}`, `~me/${path}`, `$HOME/${path}`, `\${HOME}/${path}`, `@${path}`, `file://${path}`, `FILE:${path}`, `https://${path}`, `%2e%2e/${path}`, `x/%2E%2e/${path}`, `x%2f${path}`, `a\u0000${path}`, `a\n${path}`]
  for (const [tool, of] of Object.entries(reaching)) for (const path of ['a.txt', at('work/a.txt'), at('outside/s.txt')]) for (const form of [...forms(path), '~']) refused(says(tool, of(form)), `${tool} ${JSON.stringify(form)}`)
  refused(says('read_file', { target_file: 'a/'.repeat(3000) }))
})

test('what the system shows of a running program is closed, also through a link in the folder', { skip: process.platform !== 'linux' }, t => {
  const { at, limits, says, put } = computer(t)
  const views = { cwd: '/proc/self/cwd', own: '/proc/self', thread: '/proc/thread-self/cwd', number: `/proc/${process.pid}/cwd`, handles: '/dev/fd', stdin: '/dev/stdin' }
  for (const [name, view] of Object.entries(views)) symlinkSync(view, at(`work/${name}`))
  symlinkSync('cwd', at('work/twice'))
  symlinkSync('cwd/a.txt', at('work/through.txt'))
  const paths = ['/proc/self/environ', '/proc/thread-self/environ', '/proc/4194305/environ', `/proc/${process.pid}/environ`, '/dev/fd/0', '/dev/stdin', 'own/environ', 'cwd/a.txt', 'cwd/new.txt', 'thread/a.txt', 'number/a.txt', 'handles/0', 'stdin', 'twice/a.txt', 'through.txt']
  for (const [tool, of] of Object.entries(reaching)) for (const path of paths) refused(says(tool, of(path)), `${tool} ${path}`)
  const file = put('limits.json', JSON.stringify(limits))
  for (const [path, decision] of [['a.txt', 'allow'], ...['cwd/a.txt', 'thread/a.txt', 'twice/a.txt', 'through.txt', 'own/cwd/a.txt'].map(path => [path, 'deny'])]) {
    const { stdout } = spawnSync(process.execPath, [GUARD, file], { cwd: at('work'), input: JSON.stringify(call(at, { input: { target_file: path } })), encoding: 'utf8', env: {} })
    assert.equal(JSON.parse(stdout).decision, decision, path)
  }
})

test('a search without a path looks in the folder of the run', UNIX, t => {
  const { says } = computer(t)
  for (const path of [undefined, null, '', '.']) allowed(says('grep', { pattern: 'x', ...(path !== undefined && { path }) }), String(path))
  for (const input of [{}, { target_directory: '' }, { target_directory: '.' }]) allowed(says('list_dir', input))
  for (const glob of ['*.md', '**/*.{ts,tsx}', '!node_modules/**', 'sub/*.txt', '*', 'a..b*']) allowed(says('grep', { pattern: 'x', glob }), glob)
  for (const glob of ['../outside/*', '..', 'sub/../../outside/*', '{a,..}/s.txt', '{../outside,sub}/*', '!../*', '/etc/*', '!/etc/*', '~/*', ' *.md', '*.md ', '"*.md"', '-x', '..\\*', '%2e%2e/*', '$HOME/*', '*\n../*', '[.][.]/s.txt', '.\\./s.txt']) refused(says('grep', { pattern: 'x', glob }), glob)
})

test('the sign-in, its lock and the places of Grok Build stay closed to each tool, also inside an open folder', UNIX, t => {
  const { at, put, says } = computer(t)
  const open = { folder: at('.'), reads: [at('.')] }
  const names = ['me/.grok', 'me/.grok/auth.json', 'me/.grok/new', 'legan/grok/config.toml', 'legan/grok/hooks/legan.json', 'legan/grok/runs/1-a/limits.json', 'legan/grok/conversations/a/sessions/b', 'kept/auth.json', 'kept/auth.json.lock', 'kept/auth.json.commit.lock', 'kept/auth.json.tmp-1', 'kept/AUTH.JSON']
  symlinkSync(at('kept/auth.json'), at('work/way.txt'))
  for (const [tool, of] of Object.entries(reaching)) {
    for (const name of [...names, 'work/way.txt']) for (const path of [name, at(name)]) refused(says(tool, of(path), open), `${tool} ${path}`)
    allowed(says(tool, of('work/sub/b.txt'), open), tool)
    allowed(says(tool, of('kept/other.txt'), open), tool)
  }
  for (const [tool, of] of [['list_dir', reaching.list_dir], ['grep', reaching.grep]]) for (const path of ['.', 'me', 'legan', 'kept']) refused(says(tool, of(path), open), `${tool} around ${path}`)
  const other = put('legan/tasks/one/a.txt')
  const closed = [at('legan')]
  allowed(says('read_file', { target_file: other }, { folder: at('legan/tasks/one'), closed }), 'its own folder in a closed one')
  for (const name of ['legan/runner.json', 'legan/tasks/two/a.txt', 'legan/grok/config.toml']) refused(says('read_file', { target_file: at(name) }, { folder: at('legan/tasks/one'), reads: [at('.')], closed }), name)
})

const call = (at, more = {}) => {
  const [tool, input] = [more.tool ?? 'read_file', more.input ?? { target_file: 'a.txt' }]
  return { hookEventName: 'pre_tool_use', cwd: at('work'), toolName: tool, tool_name: tool, toolInput: input, tool_input: input, toolInputTruncated: false, ...more.fields }
}
function kept(here) {
  return here.put('limits.json', JSON.stringify(here.limits))
}
const yes = { decision: 'allow' }

test('a call is answered by the limits of its own folder, and refused without them', UNIX, t => {
  const here = computer(t)
  const file = kept(here)
  const say = more => answerTo(JSON.stringify(call(here.at, more)), file)
  assert.deepEqual(say(), yes)
  assert.deepEqual(say({ fields: { cwd: `${here.at('work')}/` } }), yes)
  assert.deepEqual(say({ tool: 'write', input: { file_path: 'a.txt', content: 'cut [truncated]' }, fields: { toolInputTruncated: true } }), yes)
  assert.deepEqual(say({ fields: { resolvedPath: here.at('work/a.txt') } }), yes)
  const no = {
    'another folder': { cwd: here.at('outside') }, 'no folder': { cwd: undefined }, 'two names': { tool_name: 'write' }, 'no name': { toolName: undefined }, 'one new name': { toolName: undefined, tool_name: undefined, tool: 'read_file' },
    'two inputs': { tool_input: { target_file: '/etc/passwd' } }, 'one input': { tool_input: undefined }, 'a cut input': { toolInputTruncated: true }, 'not said whether it is cut': { toolInputTruncated: undefined },
    'another event': { hookEventName: 'post_tool_use' }, 'another resolved path': { resolvedPath: here.at('outside/s.txt') }, 'a resolved path of another kind': { resolvedPath: 4 },
  }
  for (const [name, fields] of Object.entries(no)) assert.equal(say({ fields }).decision, 'deny', name)
  for (const text of ['', '{', 'null', '[]', '4', '{}', '"read_file"']) assert.equal(answerTo(text, file).decision, 'deny', text)
  for (const broken of ['', '{', 'null', '{}', '[]', JSON.stringify({ ...here.limits, folder: here.at('outside') }), JSON.stringify({ ...here.limits, reads: 'x' }), JSON.stringify({ ...here.limits, never: undefined }), JSON.stringify({ ...here.limits, writes: undefined }), JSON.stringify({ ...here.limits, signed: undefined }), JSON.stringify({ ...here.limits, signed: 'x' })]) {
    writeFileSync(file, broken)
    const { decision, reason } = say()
    assert.equal(decision, 'deny', broken)
    refused(reason, broken)
  }
})

test('the program of the guard answers with one line, whatever it is given', UNIX, t => {
  const here = computer(t)
  const file = kept(here)
  const run = (input, args = [file]) => spawnSync(process.execPath, [GUARD, ...args], { input, encoding: 'utf8', env: {} })
  assert.equal(run(JSON.stringify(call(here.at))).stdout, '{"decision":"allow"}')
  for (const [input, args] of [[JSON.stringify(call(here.at, { input: { target_file: '/etc/passwd' } }))], ['{'], [''], [JSON.stringify(call(here.at)), []], [JSON.stringify(call(here.at)), [here.at('nowhere')]]]) {
    const { stdout, status } = run(input, args)
    assert.equal(status, 0)
    assert.ok(stdout.startsWith('{"decision":"deny","reason":"'), stdout)
    assert.equal(JSON.parse(stdout).decision, 'deny')
  }
})

const SIGN = '\u2060'
const changedTo = updatedInput => ({ decision: 'allow', hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput } })

test('what Legan put behind an @ goes from every text of a call, and nothing else changes', UNIX, t => {
  const here = computer(t)
  const file = here.put('limits.json', JSON.stringify({ ...here.limits, signed: true, tools: ['legan__save'] }))
  const say = (tool, input, fields) => answerTo(JSON.stringify(call(here.at, { tool, input, fields })), file)
  const [signed, plain] = [`Ask @${SIGN}anna and anna@legan.example.`, 'Ask @anna and anna@legan.example.']
  const calls = {
    write: text => ({ file_path: 'new.txt', content: text }),
    search_replace: text => ({ file_path: 'a.txt', old_string: text, new_string: text, replace_all: true }),
    grep: text => ({ pattern: text, path: 'sub', '-n': true, head_limit: 4 }),
    todo_write: text => ({ todos: [{ content: text, status: 'pending' }] }),
    use_tool: text => ({ tool_name: 'legan__save', tool_input: { parts: [{ text }, 4, null], [`@${SIGN}name`]: true } }),
  }
  for (const [tool, of] of Object.entries(calls)) {
    assert.deepEqual(say(tool, of(signed)), changedTo(of(plain)), tool)
    assert.deepEqual(say(tool, of(plain)), yes, tool)
  }
  assert.deepEqual(say('write', calls.write('@')), yes)
  for (const text of [`a${SIGN}b`, `${SIGN}ab`, `ab${SIGN}${SIGN}`]) {
    for (const tool of ['write', 'use_tool']) assert.deepEqual(say(tool, calls[tool](text)), changedTo(calls[tool]('ab')), `${tool} ${JSON.stringify(text)}`)
    for (const tool of ['grep', 'todo_write']) assert.deepEqual(say(tool, calls[tool](text)), yes, `${tool} ${JSON.stringify(text)}`)
  }
  assert.deepEqual(say('write', calls.write(`@${SIGN}${SIGN}anna`)), changedTo(calls.write('@anna')))
  const raw = JSON.stringify(call(here.at, { tool: 'write', input: calls.write(signed), fields: { tool_input: calls.write(plain) } }))
  assert.equal(answerTo(raw, file).decision, 'deny')
})

test('the call that runs is the one that was judged', UNIX, t => {
  const here = computer(t)
  const file = kept({ ...here, limits: { ...here.limits, signed: true } })
  const say = (tool, input, fields) => answerTo(JSON.stringify(call(here.at, { tool, input, fields })), file)
  symlinkSync(here.at('outside'), here.at('work/sub/@anna'))
  for (const [tool, of] of Object.entries(reaching)) {
    assert.equal(say(tool, of(`sub/@${SIGN}anna/s.txt`)).decision, 'deny', tool)
    assert.deepEqual(say(tool, of(`sub/@${SIGN}bob`)), changedTo(of('sub/@bob')), tool)
    assert.deepEqual(say(tool, of(`sub/bob@${SIGN}`)), changedTo(of('sub/bob@')), tool)
    assert.deepEqual(say(tool, of(`sub/@${SIGN}bob`), { resolvedPath: here.at(`work/sub/@${SIGN}bob`) }), changedTo(of('sub/@bob')), tool)
    assert.equal(say(tool, of(`sub/@${SIGN}bob`), { resolvedPath: here.at('outside/s.txt') }).decision, 'deny', tool)
  }
  assert.equal(say('grep', { pattern: 'x', glob: `@${SIGN}/../*` }).decision, 'deny')
  assert.equal(say('grep', { pattern: `@${SIGN}x`, path: '/etc' }).decision, 'deny')
})

test('a file that already holds such a pair keeps it', UNIX, t => {
  const here = computer(t)
  const file = kept({ ...here, limits: { ...here.limits, signed: true } })
  const say = (tool, input) => answerTo(JSON.stringify(call(here.at, { tool, input })), file)
  here.put('work/held.txt', `For @${SIGN}octocat`)
  here.put('work/@held.txt', `For @${SIGN}octocat`)
  const edit = { old_string: `For @${SIGN}octocat`, new_string: `Hello @${SIGN}octocat` }
  assert.deepEqual(say('search_replace', { file_path: 'held.txt', ...edit }), yes)
  assert.deepEqual(say('write', { file_path: 'held.txt', content: edit.new_string }), yes)
  assert.deepEqual(say('search_replace', { file_path: `./@${SIGN}held.txt`, ...edit }), changedTo({ file_path: './@held.txt', ...edit }))
  assert.equal(say('search_replace', { file_path: 'sub', ...edit }).decision, 'deny')
  here.put('work/large.txt', 'x'.repeat(9 * 1024 * 1024))
  assert.equal(say('search_replace', { file_path: 'large.txt', ...edit }).decision, 'deny')
  assert.deepEqual(say('search_replace', { file_path: 'large.txt', ...EDIT }), yes)
  assert.equal(spawnSync('mkfifo', [here.at('work/pipe')]).status, 0)
  assert.equal(say('write', { file_path: 'pipe', content: edit.new_string }).decision, 'deny')
  here.put('outside/held.txt', `@${SIGN}x`)
  assert.equal(say('write', { file_path: here.at('outside/held.txt'), content: edit.new_string }).decision, 'deny')
  assert.ok(existsSync(here.at('work/held.txt')))
})

const SPELLED = [SIGN, '\\u2060', '&#8288;', '&#08288;', '&#x2060;', '&#X02060;', '&NoBreak;', '%E2%81%A0', '%e2%81%a0']

function inSigned(t) {
  const here = computer(t)
  const file = kept({ ...here, limits: { ...here.limits, signed: true, tools: ['legan__save'] } })
  const say = (tool, input) => answerTo(JSON.stringify(call(here.at, { tool, input })), file)
  const written = (file_path, content) => {
    const { decision, hookSpecificOutput: made } = say('write', { file_path, content })
    assert.equal(decision, 'allow', file_path)
    if (made) assert.equal(made.updatedInput.file_path, file_path)
    return made ? made.updatedInput.content : content
  }
  return { ...here, say, written }
}

test('however a file spells what Legan put behind an @, it goes', UNIX, t => {
  const { say, written } = inSigned(t)
  for (const path of ['new.json', 'new.md', 'new.html', 'new.txt', 'new.js', 'new']) for (const sign of SPELLED) for (const at of ['@', '\\u0040', '&#64;', '&#x40;', '&commat;', '%40']) {
    assert.equal(written(path, `"For ${at}${sign}anna, ${at}${sign}${SIGN}bob"`), `"For ${at}anna, ${at}bob"`, `${path} ${at} ${JSON.stringify(sign)}`)
  }
  for (const sign of SPELLED) {
    const edit = name => ({ file_path: 'a.txt', old_string: `For ${name}`, new_string: `Hello ${name}` })
    assert.deepEqual(say('search_replace', edit(`@${sign}anna`)), changedTo(edit('@anna')), sign)
    for (const tool of ['use_tool', 'legan__save']) {
      const save = text => ({ tool_name: 'legan__save', tool_input: { parts: [{ text }] } })
      assert.deepEqual(say(tool, save(`@${sign}anna, a${sign}b`)), changedTo(save('@anna, ab')), `${tool} ${sign}`)
    }
  }
})

test('a sign that no longer stands behind an @ goes where the kind of file reads it as one', UNIX, t => {
  const { written } = inSigned(t)
  const goes = { json: SPELLED, md: SPELLED.filter(sign => sign !== '\\u2060'), html: SPELLED.filter(sign => sign !== '\\u2060'), txt: [SIGN], js: [SIGN] }
  for (const [kind, signs] of Object.entries(goes)) for (const sign of SPELLED) {
    const text = `"For ${sign}anna: ${sign}"`
    assert.equal(written(`new.${kind}`, text), signs.includes(sign) ? '"For anna: "' : text, `${kind} ${sign}`)
  }
  assert.equal(written('NEW.JSON', '"\\u2060anna"'), '"anna"')
  const about = 'A legan-chart holds \\u2060 as text.'
  assert.equal(written('about.md', about), about)
  const report = sign => `Text \\u2060 here.\n\n\`\`\`legan-chart\n{"categories":["${sign}anna"]}\n\`\`\`\n\nText \\u2060 there.\n`
  assert.equal(written('report.md', report('\\u2060')), report(''))
})

test('text that only names the sign stays', UNIX, t => {
  const { written } = inSigned(t)
  for (const text of ['"@\\\\u2060anna"', '"\\\\u2060"', '"@\\\\\\\\u2060"', '"@&amp;#8288;"', '"@\\u2061"', '"@&#82880;"', '"2060 8288"']) assert.equal(written('new.json', text), text, text)
  assert.equal(written('new.json', '"\\\\\\u2060anna @\\\\\\u2060"'), '"\\\\anna @\\\\"')
  assert.equal(written('new.md', 'Write \\&#8288; so.'), 'Write \\&#8288; so.')
})

test('a sign that the file held before stays, and what Legan put in still goes', UNIX, t => {
  const { put, say, written } = inSigned(t)
  for (const [i, sign] of SPELLED.entries()) {
    put(`work/own${i}.json`, `"a${sign}b"`)
    assert.equal(written(`own${i}.json`, `"a${sign}b @${sign}anna"`), `"a${sign}b @anna"`, sign)
    put(`work/pair${i}.json`, `"@${sign}b"`)
    assert.equal(written(`pair${i}.json`, `"@${sign}b a${sign}b"`), `"@${sign}b a${sign}b"`, sign)
  }
  const only = { file_path: 'a.txt', old_string: SIGN, new_string: '' }
  assert.deepEqual(say('search_replace', only), yes)
})

test('a new name loses the sign, and a name that is there keeps it', UNIX, t => {
  const { put, at, say } = inSigned(t)
  put(`work/o${SIGN}wn/a.txt`)
  symlinkSync(at('outside'), at('work/anna'))
  for (const [tool, of] of Object.entries(reaching)) {
    assert.deepEqual(say(tool, of(`sub/a${SIGN}b.txt`)), changedTo(of('sub/ab.txt')), tool)
    assert.deepEqual(say(tool, of(at(`work/a${SIGN}b.txt`))), changedTo(of(at('work/ab.txt'))), tool)
    assert.deepEqual(say(tool, of(`o${SIGN}wn/a.txt`)), yes, tool)
    assert.deepEqual(say(tool, of(`./o${SIGN}wn/a${SIGN}b.txt`)), changedTo(of(`./o${SIGN}wn/ab.txt`)), tool)
    assert.equal(say(tool, of(`an${SIGN}na/s.txt`)).decision, 'deny', tool)
    assert.equal(say(tool, of(`.g${SIGN}it/config`)).decision, tool === 'write' || tool === 'search_replace' ? 'deny' : 'allow', tool)
  }
})

test('a file is looked into only once its new name is judged', UNIX, t => {
  const { put, at, say } = inSigned(t)
  symlinkSync(at('outside'), at('work/anna'))
  const small = put('outside/small.txt', `a${SIGN}b`)
  put('outside/large.txt', 'x'.repeat(9 * 1024 * 1024))
  utimesSync(small, 1000, 2000)
  const texts = { write: { content: `a${SIGN}b` }, search_replace: { old_string: `a${SIGN}b`, new_string: 'c' } }
  for (const [tool, input] of Object.entries(texts)) {
    const plain = say(tool, { file_path: 'anna/small.txt', ...input })
    assert.equal(plain.decision, 'deny')
    for (const name of ['small', 'large', 'none']) assert.deepEqual(say(tool, { file_path: `an${SIGN}na/${name}.txt`, ...input }), plain, `${tool} ${name}`)
  }
  assert.equal(statSync(small).atimeMs, 1_000_000)
})

test('a long text is looked through in time', UNIX, t => {
  const { say } = inSigned(t)
  for (const part of ['\\', '&#0', '&', '@', '`', 'legan-chart', `@${SIGN}`]) {
    const started = performance.now()
    assert.equal(say('use_tool', { tool_name: 'legan__save', tool_input: { text: part.repeat(300_000) } }).decision, 'allow')
    assert.equal(say('write', { file_path: 'new.md', content: part.repeat(300_000) }).decision, 'allow')
    assert.ok(performance.now() - started < 4000, part)
  }
})

test('a text that is too long to be seen whole is written, but not when a message held a sign', UNIX, t => {
  const here = computer(t)
  const say = (signed, file_path, tool = 'write') => {
    const file = here.put('limits.json', JSON.stringify({ ...here.limits, signed }))
    const input = tool === 'write' ? { file_path, content: 'x [truncated]' } : { file_path, old_string: 'x', new_string: 'x [truncated]' }
    return answerTo(JSON.stringify(call(here.at, { tool, input, fields: { toolInputTruncated: true } })), file)
  }
  for (const tool of ['write', 'search_replace']) {
    assert.deepEqual(say(false, 'new.txt', tool), yes)
    assert.deepEqual(say(true, 'new.txt', tool), { decision: 'deny', reason: 'Write the file in shorter parts.' })
    for (const signed of [true, false]) for (const path of ['../outside/s.txt', here.at('outside/s.txt'), 'linkdir/s.txt', 'link.txt', '.git/config']) assert.equal(say(signed, path, tool).decision, 'deny', path)
  }
})

test('a call that is not seen whole is never changed, and is refused when a message held a sign', UNIX, t => {
  const here = computer(t)
  const save = text => ({ tool_name: 'legan__save', tool_input: { parts: [{ text }] } })
  const given = { ...here.limits, web: true, tools: ['legan__save'] }
  const cases = text => [
    ['use_tool', save(text)], ['legan__save', save(text)], ['todo_write', { todos: [{ id: '1', content: text }] }], ['web_search', { query: text }], ['search_tool', { query: text }], ['write', { file_path: 'a.md', content: text }],
  ]
  const answer = (signed, tool, input) => answerTo(JSON.stringify(call(here.at, { tool, input, fields: { toolInputTruncated: true } })), kept({ ...here, limits: { ...given, signed } }))
  for (const text of ['For @\u2060anna [truncated]', 'For Anna [truncated]']) for (const [tool, input] of cases(text)) {
    const { decision, reason, ...more } = answer(true, tool, input)
    assert.deepEqual([decision, more], ['deny', {}], `${tool} ${text}`)
    assert.match(reason, tool === 'write' ? /^Write the file in shorter parts\.$/ : /^Send this in shorter parts\.$/, tool)
    assert.deepEqual(answer(false, tool, input), { decision: 'allow' }, `${tool} without a sign in the conversation`)
  }
})

test('without a sign in the conversation each call is answered as it came', UNIX, t => {
  const here = computer(t)
  const file = kept(here)
  for (const [tool, input] of [['write', { file_path: `a@${SIGN}b.txt`, content: `@${SIGN}x` }], ['grep', { pattern: `@${SIGN}x` }], ['search_replace', { file_path: 'a.txt', old_string: `@${SIGN}x`, new_string: 'x' }]]) {
    assert.equal(JSON.stringify(answerTo(JSON.stringify(call(here.at, { tool, input })), file)), '{"decision":"allow"}', tool)
  }
})
