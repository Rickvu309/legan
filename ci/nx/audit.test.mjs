import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { GIT_IGNORE_RULES, auditTarget, cachedTargets, decodeString, freshCompare, globRegex, inputPatterns, isGitFileList, main, repoFiles, splitArgs, tracedPaths, tracedPathsFromFile, undeclaredAccesses } from './audit.mjs'
import { batchPlan } from '../nx.mjs'

const root = resolve(import.meta.dirname, '../..')
const registry = JSON.parse(readFileSync(join(root, 'ci/nx/projects.json'), 'utf8'))
const nxJson = JSON.parse(readFileSync(join(import.meta.dirname, '../../nx.json'), 'utf8'))
const hasStrace = !spawnSync('strace', ['-V'], { stdio: 'ignore' }).error
const scratch = t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-nx-audit-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const write = (dir, path, text = '') => {
  mkdirSync(dirname(join(dir, path)), { recursive: true })
  writeFileSync(join(dir, path), text)
}

test('globs match the way Nx input globs do, dotfiles included', () => {
  const cases = [
    ['app/**/*', ['app/a.ts', 'app/src/deep/b.tsx', 'app/.storybook/main.js'], ['app', 'apps/a.ts', 'server/app/a.ts']],
    ['**/pack.yml', ['pack.yml', 'app/src/pack.yml'], ['app/src/pack.yml.bak', 'app/src/xpack.yml']],
    ['ci/nx/*', ['ci/nx/task.mjs', 'ci/nx/.hidden'], ['ci/nx/sub/x.mjs', 'ci/nx.mjs']],
    ['.gitignore', ['.gitignore'], ['app/.gitignore']],
    ['**/.gitignore', ['.gitignore', 'server/.gitignore'], ['server/.gitignore.d/x']],
    ['shared/**', ['shared/a.ts', 'shared/x/y.ts'], ['sharedx/a.ts']],
    ['app/{src,scripts}/*.mjs', ['app/src/a.mjs', 'app/scripts/b.mjs'], ['app/lib/a.mjs']],
    ['app/?.ts', ['app/a.ts'], ['app/ab.ts']],
    ['a+b/(c).ts', ['a+b/(c).ts'], ['aab/c.ts']],
  ]
  for (const [glob, yes, no] of cases) {
    for (const path of yes) assert.ok(globRegex(glob).test(path), `${glob} matches ${path}`)
    for (const path of no) assert.ok(!globRegex(glob).test(path), `${glob} does not match ${path}`)
  }
})

test('inputs expand through nx.json namedInputs and the project root, and skip runtime and env inputs', () => {
  const namedInputs = { base: ['{workspaceRoot}/a/**/*', { runtime: 'node x' }, { env: 'CI' }], outer: ['base', '!{workspaceRoot}/a/secret.txt'] }
  assert.deepEqual(inputPatterns(['outer', '{projectRoot}/src/**/*', { fileset: '{workspaceRoot}/b.json' }, { externalDependencies: ['x'] }], { namedInputs, projectRoot: 'pkg' }), {
    include: ['a/**/*', 'pkg/src/**/*', 'b.json'],
    exclude: ['a/secret.txt'],
  })
  assert.throws(() => inputPatterns(['nope'], { namedInputs }), /input nope is neither/)
  assert.throws(() => inputPatterns(['^base'], { namedInputs }), /cannot expand \^base/)
  assert.throws(() => inputPatterns(['loop'], { namedInputs: { loop: ['loop'] } }), /namedInputs loop: loop -> loop/)
})

test('every cached registry target expands to file globs the audit can check', () => {
  const targets = cachedTargets(registry, nxJson)
  assert.deepEqual(targets.map(target => target.id), ['app:tokens', 'app:icons', 'app:lint', 'app:typecheck', 'app:harness', 'app:ds-audit', 'app:test-contracts', 'server:typecheck', 'server:lint', 'runner:test', 'cli:test', 'railway:typecheck', 'nx-cache:test', 'ci:boundaries'])
  for (const target of targets) {
    assert.ok(target.include.includes('ci/nx/*') && target.include.includes('nx.json'), `${target.id} carries the toolchain globs`)
    assert.match(target.command, /^node ci\/nx\/task\.mjs /)
  }
  const boundaries = targets.find(target => target.id === 'ci:boundaries')
  for (const glob of ['packwerk.yml', '**/pack.yml', '**/package.json', '**/.gitignore']) assert.ok(boundaries.include.includes(glob), glob)
  for (const id of ['app:lint', 'server:lint']) assert.ok(targets.find(target => target.id === id).include.includes('.gitignore'), id)
  const contracts = targets.find(target => target.id === 'app:test-contracts')
  for (const glob of ['app/**/*', 'shared/**/*', 'cli/test/stories.test.js', 'server/src/modules/runs/states.ts', 'server/src/modules/channels/index.ts', 'app/package.json', 'app/bun.lock']) assert.ok(contracts.include.includes(glob), `app:test-contracts declares ${glob}`)
  for (const glob of ['cli/**/*', 'app/**/*', 'packwerk.yml', 'shared/**/*', 'app/bun.lock']) assert.ok(targets.find(target => target.id === 'cli:test').include.includes(glob), `cli:test declares ${glob}`)
  assert.ok(targets.find(target => target.id === 'runner:test').include.includes('runner/**/*'))
})

test('strace arguments split at the top level, and strings decode their escapes', () => {
  assert.deepEqual(splitArgs('AT_FDCWD</r, x>, "a,b", [1, 2], {st_mode=S_IFREG, st_size=3}, 0) = 0'), ['AT_FDCWD</r, x>', '"a,b"', '[1, 2]', '{st_mode=S_IFREG, st_size=3}', '0'])
  assert.deepEqual(splitArgs('"/a\\"b", ["node", "x)"], 0x1 /* 3 vars */) = 0'), ['"/a\\"b"', '["node", "x)"]', '0x1 /* 3 vars */'])
  assert.equal(decodeString('"a\\"b\\\\c\\n"'), 'a"b\\c\n')
  assert.equal(decodeString('"caf\\303\\251"'), 'café')
  assert.equal(decodeString('"\\x41\\x42"'), 'AB')
  assert.equal(decodeString('O_RDONLY'), null)
})

test('a trace resolves every path against the folder strace names for it, and marks content reads apart from existence checks', () => {
  const trace = [
    'execve("/usr/bin/node", ["node", "ci/nx/task.mjs"], 0x7ffd /* 20 vars */) = 0',
    'openat(AT_FDCWD</r>, "ci/nx/task.mjs", O_RDONLY|O_CLOEXEC) = 3</r/ci/nx/task.mjs>',
    'newfstatat(AT_FDCWD</r>, "/r/app/package.json", {st_mode=S_IFREG|0644, st_size=10, ...}, 0) = 0',
    'statx(20</r/app/src/a.ts>, "", AT_STATX_SYNC_AS_STAT|AT_EMPTY_PATH, STATX_ALL, {stx_mask=STATX_ALL}) = 0',
    'openat(7</r/app/src>, "b.ts", O_RDONLY) = 8</r/app/src/b.ts>',
    'readlink("/proc/self/exe", "/usr/bin/node", 4096) = 13',
    'chdir("app") = 0',
    'access("vite.config.js", F_OK) = -1 ENOENT (No such file or directory)',
    'open("lint.json", O_RDONLY) = 4</r/app/lint.json>',
    '+++ exited with 0 +++',
  ].join('\n')
  assert.deepEqual(tracedPaths(trace, { cwd: '/r' }), [
    { path: '/usr/bin/node', read: true },
    { path: '/r/ci/nx/task.mjs', read: true },
    { path: '/r/app/package.json', read: false },
    { path: '/r/app/src/a.ts', read: false },
    { path: '/r/app/src/b.ts', read: true },
    { path: '/proc/self/exe', read: true },
    { path: '/r/app', read: false },
    { path: '/r/app/vite.config.js', read: false },
    { path: '/r/app/lint.json', read: true },
  ])
})

test('parsing a trace from a file matches parsing the same text, including a long file and lines that carry cwd and git-list state', async t => {
  const dir = scratch(t)
  const fixtures = [
    [
      'execve("/usr/bin/node", ["node", "ci/nx/task.mjs"], 0x7ffd /* 20 vars */) = 0',
      'openat(AT_FDCWD</r>, "ci/nx/task.mjs", O_RDONLY|O_CLOEXEC) = 3</r/ci/nx/task.mjs>',
      'newfstatat(AT_FDCWD</r>, "/r/app/package.json", {st_mode=S_IFREG|0644, st_size=10, ...}, 0) = 0',
      'statx(20</r/app/src/a.ts>, "", AT_STATX_SYNC_AS_STAT|AT_EMPTY_PATH, STATX_ALL, {stx_mask=STATX_ALL}) = 0',
      'openat(7</r/app/src>, "b.ts", O_RDONLY) = 8</r/app/src/b.ts>',
      'readlink("/proc/self/exe", "/usr/bin/node", 4096) = 13',
      'chdir("app") = 0',
      'access("vite.config.js", F_OK) = -1 ENOENT (No such file or directory)',
      'open("lint.json", O_RDONLY) = 4</r/app/lint.json>',
      '+++ exited with 0 +++',
    ].join('\n'),
    [
      `execve("/usr/bin/git", ["git", "-C", "${dir}", "ls-files", "-co", "--exclude-standard", "-z"], 0x1) = 0`,
      `openat(AT_FDCWD<${dir}>, ".git/HEAD", O_RDONLY) = 3`,
      `openat(AT_FDCWD<${dir}>, ".git/config", O_RDONLY) = 3`,
      `openat(AT_FDCWD<${dir}>, ".git/index", O_RDONLY) = 3`,
    ].join('\n'),
    [
      `execve("/usr/bin/git", ["git", "-C", "${dir}", "rev-parse", "HEAD"], 0x1) = 0`,
      `openat(AT_FDCWD<${dir}>, ".git/HEAD", O_RDONLY) = 3`,
    ].join('\n'),
    '',
    'open("alone.txt", O_RDONLY) = 3',
  ]
  for (const [i, text] of fixtures.entries()) {
    const path = join(dir, `trace.${i}`)
    writeFileSync(path, text)
    assert.deepEqual(await tracedPathsFromFile(path, { cwd: '/r' }), tracedPaths(text, { cwd: '/r' }))
    writeFileSync(path, `${text}\n`)
    assert.deepEqual(await tracedPathsFromFile(path, { cwd: '/r' }), tracedPaths(`${text}\n`, { cwd: '/r' }))
  }
  const long = [
    'execve("/usr/bin/node", ["node", "ci/nx/task.mjs"], 0x1) = 0',
    'openat(AT_FDCWD</r>, "start.txt", O_RDONLY) = 3',
    ...Array.from({ length: 20000 }, (_, i) => `newfstatat(AT_FDCWD</r>, "/r/pad/${i}.txt", {st_mode=S_IFREG|0644, st_size=1, ...}, 0) = 0`),
    'chdir("app") = 0',
    'open("after-chdir.txt", O_RDONLY) = 4',
    `execve("/usr/bin/git", ["git", "-C", "/r", "ls-files", "-co", "--exclude-standard", "-z"], 0x1) = 0`,
    'openat(AT_FDCWD</r>, ".git/HEAD", O_RDONLY) = 3',
    '+++ exited with 0 +++',
  ].join('\n')
  const longPath = join(dir, 'trace.long')
  writeFileSync(longPath, long)
  const streamed = await tracedPathsFromFile(longPath, { cwd: '/r' })
  assert.deepEqual(streamed, tracedPaths(long, { cwd: '/r' }))
  assert.deepEqual(streamed[0], { path: '/usr/bin/node', read: true })
  assert.deepEqual(streamed[1], { path: '/r/start.txt', read: true })
  assert.deepEqual(streamed.find(entry => entry.path === '/r/app/after-chdir.txt'), { path: '/r/app/after-chdir.txt', read: true })
  assert.deepEqual(streamed.at(-1), { path: '/r/.git/HEAD', read: true, gitFileList: true })
})

test('an undeclared read fails, an existence check is only counted, and node_modules, .nx, outputs and git ignore rules are left out', t => {
  const dir = scratch(t)
  for (const file of ['app/a.ts', 'app/b.ts', 'app/dist/out.js', 'app/node_modules/x/index.js', '.nx/installation/x', 'secret.txt', 'README.md', '.git/HEAD', '.git/info/exclude', 'app/.env']) write(dir, file, 'x')
  const files = new Set(['app/a.ts', 'app/b.ts', 'secret.txt', 'README.md'])
  const at = path => join(dir, path)
  const accesses = [
    { path: at('app/a.ts'), read: true },
    { path: at('app/b.ts'), read: false },
    { path: at('app/dist/out.js'), read: true },
    { path: at('app/node_modules/x/index.js'), read: true },
    { path: at('.nx/installation/x'), read: true },
    { path: at('secret.txt'), read: true },
    { path: at('README.md'), read: false },
    { path: at('.git/HEAD'), read: true },
    { path: at('.git/info/exclude'), read: true },
    { path: at('app/.env'), read: true },
    { path: at('app'), read: true },
    { path: at('missing.txt'), read: true },
    { path: '/etc/hostname', read: true },
  ]
  const found = undeclaredAccesses(accesses, { root: dir, files, include: ['app/**/*'], outputs: ['app/dist'] })
  assert.deepEqual(found.reads, ['.git/HEAD', 'app/.env', 'secret.txt'], '.git/HEAD shows a git-dependent check, and a gitignored file is never hashed even when the glob matches it')
  assert.deepEqual(found.probes, ['README.md'])
  assert.deepEqual(found.gitRules, ['.git/info/exclude'])
  assert.deepEqual(GIT_IGNORE_RULES, ['.git', '.git/info/exclude'])
  assert.deepEqual(undeclaredAccesses(accesses, { root: dir, files, include: ['app/**/*', 'secret.txt'], exclude: ['app/a.ts'], outputs: ['app/dist'] }).reads, ['.git/HEAD', 'app/.env', 'app/a.ts'], 'an excluded glob does not cover its file')
})

test('only read-only git file-listing child processes may read .git metadata, while git rev-parse HEAD or direct .git reads still fail', t => {
  assert.equal(isGitFileList(['/usr/bin/git', '-C', '/r', 'ls-files', '-co', '--exclude-standard', '-z']), true)
  assert.equal(isGitFileList(['git', '-C', '/r', 'rev-parse', '--show-toplevel']), true)
  assert.equal(isGitFileList(['git', '-C', '/r', 'check-ignore', '-q', '.']), true)
  assert.equal(isGitFileList(['git', '-C', '/r', 'rev-parse', 'HEAD']), false)
  assert.equal(isGitFileList(['git', 'status', '--porcelain']), false)
  assert.equal(isGitFileList(['node', 'ci/checks.mjs']), false)
  const dir = scratch(t)
  for (const file of ['.git/HEAD', '.git/config', '.git/index', 'app/a.ts']) write(dir, file, 'x')
  const files = new Set(['app/a.ts'])
  const lsTrace = [
    `execve("/usr/bin/git", ["git", "-C", "${dir}", "ls-files", "-co", "--exclude-standard", "-z"], 0x1) = 0`,
    `openat(AT_FDCWD<${dir}>, ".git/HEAD", O_RDONLY) = 3`,
    `openat(AT_FDCWD<${dir}>, ".git/config", O_RDONLY) = 3`,
    `openat(AT_FDCWD<${dir}>, ".git/index", O_RDONLY) = 3`,
  ].join('\n')
  const headTrace = [
    `execve("/usr/bin/git", ["git", "-C", "${dir}", "rev-parse", "HEAD"], 0x1) = 0`,
    `openat(AT_FDCWD<${dir}>, ".git/HEAD", O_RDONLY) = 3`,
  ].join('\n')
  const listed = undeclaredAccesses(tracedPaths(lsTrace, { cwd: dir }), { root: dir, files, include: ['app/**/*'] })
  assert.deepEqual(listed.reads, [])
  assert.deepEqual(listed.gitRules, ['.git/HEAD', '.git/config', '.git/index'])
  const revParsed = undeclaredAccesses(tracedPaths(headTrace, { cwd: dir }), { root: dir, files, include: ['app/**/*'] })
  assert.deepEqual(revParsed.reads, ['.git/HEAD'])
})

test('the audit refuses an unknown target and a bad flag before it traces anything', async () => {
  const said = []
  assert.equal(await main(['--target', 'app:nope'], { log: line => said.push(line) }), 2)
  assert.match(said.join('\n'), /app:nope is not a cached target; the cached ones are app:tokens, app:icons/)
  assert.equal(await main(['--bogus'], { log: line => said.push(line) }), 2)
  assert.match(said.at(-1), /Usage: node ci\/nx\.mjs audit \[--fresh-compare\] \[--target <project:target>\]/)
})

test('live: strace catches a check that reads a file its inputs do not declare, and passes it once declared', { skip: !hasStrace && 'strace is not installed; the nightly nx-fresh workflow runs the read audit' }, async t => {
  const dir = scratch(t)
  cpSync(join(root, 'ci/nx/task.mjs'), join(dir, 'ci/nx/task.mjs'))
  write(dir, 'demo/check.mjs', "import { readFileSync } from 'node:fs'\nreadFileSync('../shared/rules.txt')\nreadFileSync('input.txt')\n")
  write(dir, 'demo/input.txt', 'a')
  write(dir, 'shared/rules.txt', 'r')
  execFileSync('git', ['init', '-q'], { cwd: dir })
  const files = repoFiles(dir)
  const target = include => ({ id: 'demo:check', command: 'node ci/nx/task.mjs demo node check.mjs', include, exclude: [], outputs: [] })
  const missing = await auditTarget(dir, target(['demo/**/*', 'ci/nx/*']), { files })
  assert.equal(missing.code, 0, missing.output)
  assert.deepEqual(missing.undeclared, ['shared/rules.txt'])
  const declared = await auditTarget(dir, target(['demo/**/*', 'ci/nx/*', 'shared/**/*']), { files })
  assert.deepEqual(declared.undeclared, [])
})

test('freshCompare warms an empty cache, requires a replay hit, and fails when replay misses or disagrees with live', async () => {
  const calls = []
  const ok = (id, status, cacheHit, code = 0) => ({ id, status, cacheHit, code, ok: code === 0, output: '' })
  const responses = [
    [ok('app:tokens', 'success', false), ok('app:icons', 'local-cache-kept-existing', true)],
    [ok('app:tokens', 'local-cache-kept-existing', true)],
    [ok('app:tokens', 'success', false), ok('app:icons', 'success', false)],
  ]
  const lines = []
  const code = await freshCompare(root, ['app:tokens', 'app:icons'], line => lines.push(line), {
    run: async (_root, batch, opts) => {
      calls.push({ batch, fresh: Boolean(opts?.fresh) })
      return responses.shift()
    },
  })
  assert.equal(code, 0)
  assert.deepEqual(calls, [
    { batch: ['app:tokens', 'app:icons'], fresh: false },
    { batch: ['app:tokens'], fresh: false },
    { batch: ['app:tokens', 'app:icons'], fresh: true },
  ])
  assert.match(lines.at(-1), /replayed from the cache/)
  const noHit = [
    [ok('app:tokens', 'success', false)],
    [ok('app:tokens', 'success', false)],
    [ok('app:tokens', 'success', false)],
  ]
  assert.equal(await freshCompare(root, ['app:tokens'], () => {}, { run: async () => noHit.shift() }), 1)
  const drift = [
    [ok('app:tokens', 'local-cache-kept-existing', true)],
    [ok('app:tokens', 'failure', false, 1)],
  ]
  assert.equal(await freshCompare(root, ['app:tokens'], () => {}, { run: async () => drift.shift() }), 1)
  const partialBatches = []
  const mixed = ['app:lint', 'app:typecheck', 'server:typecheck', 'server:lint']
  const firstHits = new Set(['server:lint'])
  let pass = 0
  const mixedCode = await freshCompare(root, mixed, () => {}, {
    run: async (_root, batch, opts) => {
      batchPlan(registry, batch)
      partialBatches.push({ batch, fresh: Boolean(opts?.fresh) })
      pass += 1
      return batch.map(id => {
        if (opts?.fresh) return ok(id, 'success', false)
        if (pass === 1 && !firstHits.has(id)) return ok(id, 'success', false)
        return ok(id, 'local-cache-kept-existing', true)
      })
    },
  })
  assert.equal(mixedCode, 0)
  assert.ok(partialBatches.filter(call => !call.fresh).length >= 3, 'non-rectangular replay misses split into exact sub-batches')
})

test('live: dropping a real declared input from server:lint makes the audit name the file it reads', { skip: (!hasStrace && 'strace is not installed') || (!existsSync(join(root, 'server/node_modules/.bin/oxlint')) && 'server is not installed') }, async () => {
  const lint = cachedTargets(registry, nxJson).find(target => target.id === 'server:lint')
  const files = repoFiles(root)
  const full = await auditTarget(root, lint, { files })
  assert.equal(full.code, 0, full.output)
  assert.deepEqual(full.undeclared, [])
  const dropped = await auditTarget(root, { ...lint, include: lint.include.filter(glob => glob !== '.gitignore') }, { files })
  assert.deepEqual(dropped.undeclared, ['.gitignore'])
})
