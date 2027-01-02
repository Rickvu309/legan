import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { drive, main, perform, readTask, setupFor } from './remote.mjs'
import { parseStep } from './verify/core/steps.mjs'
import { machinesFor, publicSite, sitesOf, siteStepProblems, splitSteps } from './remote/site.mjs'
import { REPEAT_CAP, copiesInput } from './remote/repeat.mjs'
import { MOST_PARTS, TASKS, checkTask, describeTask, laneArgs, planOf, scratchRef, serverTestPath, shardOf, storyPattern } from './remote/tasks.mjs'
import { MAX_SHARDS } from './stories.mjs'

const JOURNEYS = ['sign-in', 'pages-draw']
const scratch = mkdtempSync(join(tmpdir(), 'legan-remote-test-'))
after(() => rmSync(scratch, { recursive: true, force: true }))

test('the workflow offers exactly the tasks ci/remote.mjs knows, and keeps inputs out of run lines', () => {
  const workflow = readFileSync(join(import.meta.dirname, '../.github/workflows/remote.yml'), 'utf8')
  const offered = workflow.match(/options: \[([^\]]+)\]/)[1].split(',').map(t => t.trim())
  assert.deepEqual(offered, TASKS)
  const lines = workflow.split('\n')
  const indent = line => line.match(/^\s*/)[0].length
  const runLines = lines.flatMap((line, at) => {
    if (!/^\s*(- )?run:/.test(line)) return []
    const end = lines.findIndex((next, i) => i > at && next.trim() && indent(next) <= indent(line))
    return lines.slice(at, end === -1 ? undefined : end)
  })
  assert.ok(runLines.length)
  assert.ok(runLines.every(line => !line.includes('${{')), runLines.join('\n'))
  assert.match(workflow, /^permissions:\n {2}contents: read$/m)
  assert.equal(workflow.match(/persist-credentials: false/g).length, workflow.match(/uses: actions\/checkout@/g).length)
  assert.doesNotMatch(workflow.split('\n  remote:\n')[0], /actions: read/)
  assert.match(workflow, /cancel-in-progress: true/)
  assert.match(workflow, /timeout-minutes: \d+/)
  assert.doesNotMatch(workflow, /pull_request_target|secrets\./)
  for (const uses of workflow.match(/uses: \S+/g).filter(u => !u.includes('./.github'))) assert.match(uses, /@[0-9a-f]{40}$/)
})

test('the setup action installs each package in its scope and leaves only the extra installs to the workflow', () => {
  assert.deepEqual(setupFor([]), { scope: 'app', extra: [] })
  assert.deepEqual(setupFor(['server']), { scope: 'app-server', extra: [] })
  assert.deepEqual(setupFor(['site', 'server']), { scope: 'app-server-site', extra: [] })
  assert.deepEqual(setupFor(['docs-site']), { scope: 'app', extra: ['docs-site'] })
  assert.deepEqual(setupFor(['.railway']), { scope: 'app', extra: ['.railway'] })
  assert.deepEqual(setupFor(['runner']), { scope: 'app', extra: ['runner'] })
})

test('a task outside the list is refused', () => {
  assert.match(checkTask({ task: 'sh -c id' }).problems[0], /No task sh -c id/)
})

test('a lane task with no options becomes one ci/run.mjs lane', () => {
  const checked = checkTask({ task: 'site', options: {} })
  assert.deepEqual(checked.problems, [])
  assert.deepEqual(laneArgs(checked), ['ci/run.mjs', 'site'])
})

test('a story task passes the pattern and shard as their own arguments', () => {
  const checked = checkTask({ task: 'stories', options: { only: '^components-button--', shard: '2/3' } })
  assert.deepEqual(checked.problems, [])
  assert.deepEqual(laneArgs(checked), ['ci/run.mjs', 'stories', '--only', '^components-button--', '--shard', '2/3'])
  assert.equal(describeTask(checked), 'stories --only ^components-button-- --shard 2/3')
})

test('only story jobs use a shallow checkout, so proof and bench keep their merge base', () => {
  const workflow = readFileSync(join(import.meta.dirname, '../.github/workflows/remote.yml'), 'utf8')
  const depth = workflow.split('\n  remote:\n')[1].match(/fetch-depth: \$\{\{ contains\(fromJSON\('([^']+)'\), inputs.task\) && 1 \|\| 0 \}\}/)
  assert.deepEqual(JSON.parse(depth[1]), ['storybook', 'stories', 'a11y', 'parity'])
})

test('each machine runs a different shard of the full story suite', () => {
  const workflow = readFileSync(join(import.meta.dirname, '../.github/workflows/remote.yml'), 'utf8')
  assert.ok(workflow.includes('REMOTE_COPY: ${{ matrix.copy }}'))
  for (const task of ['stories', 'parity', 'a11y']) {
    const env = { REMOTE_TASK: task, REMOTE_COPIES: copiesInput(3), REMOTE_OPTIONS: '{"machines":3}' }
    for (const copy of [1, 2, 3]) {
      const checked = readTask({ ...env, REMOTE_COPY: String(copy) }, JOURNEYS)
      assert.deepEqual(checked.problems, [])
      assert.deepEqual(laneArgs(checked), ['ci/run.mjs', task, '--shard', `${copy}/3`])
    }
    for (const bad of [{}, { REMOTE_COPY: '4' }, { REMOTE_COPY: '0' }, { REMOTE_COPY: '1.5' }, { REMOTE_COPY: '1', REMOTE_COPIES: '[1,2]' }]) {
      assert.match(readTask({ ...env, ...bad }, JOURNEYS).problems[0], /match --machines/)
    }
    const filtered = readTask({ ...env, REMOTE_COPY: '2', REMOTE_OPTIONS: '{"only":"^pages-","machines":3}' }, JOURNEYS)
    assert.deepEqual(filtered.problems, [])
    assert.deepEqual(laneArgs(filtered), ['ci/run.mjs', task, '--only', '^pages-', '--shard', '2/3'])
    const shared = { ...env, REMOTE_COPY: '2', REMOTE_STORYBOOK: 'success' }
    const built = readTask({ ...shared, REMOTE_OPTIONS: '{"only":"^pages-","machines":3}' }, JOURNEYS)
    assert.deepEqual(laneArgs(built), ['ci/run.mjs', task, '--only', '^pages-', '--shard', '2/3', '--no-build'])
    const single = readTask({ ...shared, REMOTE_OPTIONS: '{"shard":"2/3"}' }, JOURNEYS)
    assert.deepEqual(laneArgs(single), ['ci/run.mjs', task, '--shard', '2/3'])
    assert.ok(readTask({ ...shared, REMOTE_OPTIONS: '{"noBuild":true}' }, JOURNEYS).problems.length)
    const repeated = readTask({ ...shared, REMOTE_COPY: '3', REMOTE_OPTIONS: '{}' }, JOURNEYS)
    assert.deepEqual(laneArgs(repeated), ['ci/run.mjs', task])
  }
})

test('ui takes a test name pattern and passes it to its lane', () => {
  const checked = checkTask({ task: 'ui', options: { only: 'a film draws' } })
  assert.deepEqual(checked.problems, [])
  assert.deepEqual(laneArgs(checked), ['ci/run.mjs', 'ui', '--only', 'a film draws'])
  assert.equal(describeTask(checked), 'ui --only a film draws')
})

test('an option the task does not take is refused and named', () => {
  assert.deepEqual(checkTask({ task: 'site', options: { only: 'x' } }).problems, ['site takes no option only.'])
  assert.match(checkTask({ task: 'stories', options: { files: ['src/a.test.ts'] } }).problems[0], /stories takes no option files; it takes only, shard/)
})

test('a pattern that is not a regular expression or holds a newline is refused', () => {
  assert.equal(storyPattern('('), null)
  assert.equal(storyPattern('a\nb'), null)
  assert.equal(storyPattern('x'.repeat(201)), null)
  assert.equal(storyPattern('^pages-(issues|inbox)--'), '^pages-(issues|inbox)--')
})

test('a shard is k/n with 1 <= k <= n, up to the most parts a lane has in CI', () => {
  assert.equal(shardOf('1/3'), '1/3')
  assert.equal(shardOf('0/3'), null)
  assert.equal(shardOf('4/3'), null)
  for (const n of Object.values(MAX_SHARDS)) assert.equal(shardOf(`${n}/${n}`), `${n}/${n}`)
  assert.equal(shardOf(`1/${MOST_PARTS + 1}`), null)
  assert.equal(shardOf('1/3; rm -rf /'), null)
})

test('a server matrix runs static once and each test shard once, preserving either failure', async () => {
  const env = { REMOTE_TASK: 'server', REMOTE_COPIES: copiesInput(3), REMOTE_OPTIONS: '{"machines":3}' }
  const machine = copy => readTask({ ...env, REMOTE_COPY: String(copy) }, JOURNEYS)
  for (const failure of [null, 'server:static', '1/3', '2/3']) {
    const calls = []
    const run = async (cmd, args) => {
      assert.equal(cmd, process.execPath)
      calls.push(args)
      return args.at(-1) === failure ? 1 : 0
    }
    for (const copy of [1, 2, 3]) {
      const checked = machine(copy)
      assert.deepEqual(checked.problems, [])
      assert.equal(await perform(checked, scratch, run), Number(failure === `${copy}/3` || (copy === 1 && failure === 'server:static')))
    }
    assert.deepEqual(calls, [
      ['ci/run.mjs', 'server:static'],
      ['ci/run.mjs', 'server', '--shard', '1/3'],
      ['ci/run.mjs', 'server', '--shard', '2/3'],
      ['ci/run.mjs', 'server', '--shard', '3/3'],
    ])
  }
  assert.match(machine(4).problems[0], /match --machines/)
  assert.ok(checkTask({ task: 'server', options: { shard: '1/2' } }).problems.length)
  assert.deepEqual(laneArgs(readTask({ REMOTE_TASK: 'server' }, JOURNEYS)), ['ci/run.mjs', 'server'])
})

test('server test files are paths under src that end in .test.ts, with or without server/', () => {
  assert.equal(serverTestPath('server/src/modules/work/work.test.ts'), 'src/modules/work/work.test.ts')
  assert.equal(serverTestPath('src/platform/config.test.ts'), 'src/platform/config.test.ts')
  assert.equal(serverTestPath('src/../../etc/passwd.test.ts'), null)
  assert.equal(serverTestPath('src/**/*.test.ts'), null)
  assert.equal(serverTestPath('src/a.ts'), null)
  assert.equal(serverTestPath('-r src/a.test.ts'), null)
  const checked = checkTask({ task: 'server', options: { files: ['server/src/a/b.test.ts'] } })
  assert.deepEqual(laneArgs(checked), ['ci/run.mjs', 'server', 'src/a/b.test.ts'])
  assert.match(checkTask({ task: 'server', options: { files: [] } }).problems[0], /1 to 20 server test files/)
})

test('a journey must be one of the saved journeys', () => {
  assert.deepEqual(checkTask({ task: 'journey', options: { journey: 'sign-in' }, journeys: JOURNEYS }).problems, [])
  assert.match(checkTask({ task: 'journey', options: { journey: '../x' }, journeys: JOURNEYS }).problems[0], /journey must be one of sign-in, pages-draw.*, or a group of them: group-1, /)
})

test('a journey group runs as CI runs it, and the scratch ref of a journey names it so two run side by side', () => {
  assert.deepEqual(checkTask({ task: 'journey', options: { journey: 'group-3' }, journeys: JOURNEYS }), { problems: [], task: 'journey', options: { journey: 'group-3' } })
  assert.match(checkTask({ task: 'journey', options: { journey: 'constructor' }, journeys: JOURNEYS }).problems[0], /journey must be one of/)
  assert.equal(describeTask({ task: 'journey', options: { journey: 'group-3' } }), 'journey group-3')
})

test('drive steps are a list of one-line strings, passed through as they are', () => {
  const steps = ['sign-in', 'in dialog Add computer: click button Close', 'find-no button Delete']
  assert.deepEqual(checkTask({ task: 'drive', options: { steps } }).options.steps, steps)
  assert.match(checkTask({ task: 'drive', options: { steps: 'sign-in' } }).problems[0], /steps must be a list/)
  assert.match(checkTask({ task: 'drive', options: { steps: ['go /x\nrm'] } }).problems[0], /one line of text/)
  assert.equal(laneArgs({ task: 'drive', options: { steps } }), null)
})

test('bench takes whole rounds and issues inside the limits, with defaults', () => {
  assert.deepEqual(checkTask({ task: 'bench', options: {} }).options, { rounds: 5, issues: 2000 })
  assert.match(checkTask({ task: 'bench', options: { rounds: 0 } }).problems[0], /rounds must be/)
  assert.match(checkTask({ task: 'bench', options: { issues: 1.5 } }).problems[0], /issues must be/)
})

test('the plan names the browser and the packages each task needs, like the ci jobs', () => {
  assert.deepEqual(planOf(checkTask({ task: 'server', options: {} })), { browser: false, install: ['server'], label: 'server' })
  assert.deepEqual(planOf(checkTask({ task: 'runner', options: {} })), { browser: false, install: ['runner'], label: 'runner' })
  assert.deepEqual(planOf(checkTask({ task: 'site', options: {} })).install, ['site', 'server'])
  assert.deepEqual(planOf(checkTask({ task: 'docs', options: {} })), { browser: true, install: ['docs-site'], label: 'docs' })
  assert.deepEqual(laneArgs(checkTask({ task: 'docs', options: {} })), ['ci/run.mjs', 'docs'])
  assert.equal(planOf(checkTask({ task: 'stories', options: {} })).browser, true)
  assert.equal(planOf(checkTask({ task: 'storybook', options: {} })).browser, false)
  for (const task of ['drive', 'journeys', 'journey', 'factory']) assert.deepEqual(planOf({ task, options: {} }).install, ['site', 'server'])
})

test('the scratch ref is remote/<branch>/<task>, never main or the branch itself', () => {
  assert.equal(scratchRef({ branch: 'minhquanvu3902/leg-82-remote-run', task: 'site', sha: 'a'.repeat(40) }), 'remote/minhquanvu3902/leg-82-remote-run/site')
  assert.equal(scratchRef({ branch: 'main', task: 'ui', sha: 'a'.repeat(40) }), 'remote/main/ui')
  assert.equal(scratchRef({ branch: '', task: 'ui', sha: 'abcdef1234' }), 'remote/detached-abcdef1/ui')
  assert.equal(scratchRef({ branch: 'we ird..name/.x.lock', task: 'ui', sha: 'a' }), 'remote/we-ird.name/x/ui')
})

test('readTask refuses a run whose checkout is not the commit it was asked for', () => {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  assert.deepEqual(readTask({ REMOTE_TASK: 'site', REMOTE_OPTIONS: '{}', REMOTE_SHA: head }, JOURNEYS).problems, [])
  assert.match(readTask({ REMOTE_TASK: 'site', REMOTE_SHA: '0'.repeat(40) }, JOURNEYS).problems[0], /The scratch ref moved/)
  assert.match(readTask({ REMOTE_TASK: 'site', REMOTE_SHA: 'HEAD' }, JOURNEYS).problems[0], /not a full commit id/)
  assert.match(readTask({ REMOTE_TASK: 'site', REMOTE_OPTIONS: '{nope' }, JOURNEYS).problems[0], /not JSON/)
})

test('the workflow runs each copy as its own job that no other copy stops, with its own name and files', () => {
  const workflow = readFileSync(join(import.meta.dirname, '../.github/workflows/remote.yml'), 'utf8')
  assert.match(workflow, /copies:\n {8}description: [^\n]+\n {8}required: false\n {8}type: string\n {8}default: '\[1\]'/)
  assert.ok(workflow.includes("strategy:\n      fail-fast: false\n      matrix:\n        copy: ${{ fromJSON(inputs.sha && inputs.sha != github.sha && '[1]' || inputs.copies || '[1]') }}"))
  assert.match(workflow, /name: \$\{\{ strategy\.job-total > 1 && format\('remote \{0\} copy \{1\}', inputs\.task, matrix\.copy\)/)
  assert.match(workflow, /name: \$\{\{ strategy\.job-total > 1 && format\('remote-\{0\}-\{1\}', inputs\.task, matrix\.copy\)/)
  assert.match(workflow, /group: remote-\$\{\{ github\.ref \}\}-\$\{\{ inputs\.task \}\}/)
})

test('one job can report a stale ref without losing the requested copy count', () => {
  const checked = readTask({ REMOTE_TASK: 'runner', REMOTE_COPY: '1', REMOTE_COPIES: copiesInput(10), REMOTE_SHA: '0'.repeat(40) }, JOURNEYS)
  assert.equal(checked.problems.length, 1)
  assert.match(checked.problems[0], /The scratch ref moved/)
})

test('readTask refuses copies that are not the list 1 to n inside the cap', () => {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  assert.deepEqual(readTask({ REMOTE_TASK: 'site', REMOTE_SHA: head, REMOTE_COPIES: copiesInput(REPEAT_CAP) }, JOURNEYS).problems, [])
  assert.match(readTask({ REMOTE_TASK: 'site', REMOTE_SHA: head, REMOTE_COPIES: copiesInput(REPEAT_CAP + 1) }, JOURNEYS).problems[0], /REMOTE_COPIES must be the list 1 to n with n at most 50/)
})

test('plan writes the outputs the workflow reads, and a refusal writes the summary and exits 2', async () => {
  const outputs = join(scratch, 'outputs')
  const summary = join(scratch, 'summary.md')
  const env = { REMOTE_OUT: join(scratch, 'out'), GITHUB_OUTPUT: outputs, GITHUB_STEP_SUMMARY: summary }
  assert.equal(await main('plan', { ...env, REMOTE_TASK: 'server', REMOTE_OPTIONS: '{"files":["src/a.test.ts"]}' }), 0)
  assert.equal(readFileSync(outputs, 'utf8'), 'browser=false\nscope=app-server\ninstall=\n')
  assert.equal(await main('plan', { ...env, REMOTE_TASK: 'stories', REMOTE_OPTIONS: '{"only":"("}' }), 2)
  assert.match(readFileSync(summary, 'utf8'), /### remote stories: refused\n\nCommit `unknown`\.\n- only must be a regular expression/)
  assert.equal(JSON.parse(readFileSync(join(scratch, 'out/summary.json'), 'utf8')).code, 2)
})

test('a site drive can open the next and the old addresses of an open app, and none of a closed one', () => {
  const app = (key, open, more = {}) => ({ key, open, address: `https://${key}.legan.app`, oldAddresses: [], ...more })
  const sites = sitesOf({ site: 'https://legan.app', products: [app('one', true, { nextAddress: 'https://next.legan.app', oldAddresses: ['https://old.legan.app'] }), app('two', false, { nextAddress: 'https://later.legan.app' })] })
  assert.deepEqual(sites, ['https://design.legan.app', 'https://legan.app', 'https://one.legan.app', 'https://next.legan.app', 'https://old.legan.app', 'https://lab.legan.app'])
})

test('a site drive opens only the public Legan sites, signed out, and installs no server', () => {
  for (const site of ['https://design.legan.app', 'design.legan.app', 'https://design.legan.app/', 'https://legan.app', 'https://task.legan.app', 'https://office.legan.app', 'office.legan.app', 'https://lab.legan.app']) assert.ok(publicSite(site), site)
  for (const site of ['https://nowhere.legan.app', 'http://office.legan.app', 'https://office.legan.app.evil.example', 'https://evil.example', 'http://design.legan.app', 'https://design.legan.app.evil.example', 'https://user@design.legan.app', 'https://design.legan.app/iframe.html', 'https://legan.app:8443', 'javascript:alert(1)']) assert.equal(publicSite(site), null, site)
  const checked = checkTask({ task: 'drive', options: { site: 'design.legan.app', steps: ['open /iframe.html?id=pages--inbox&viewMode=story', 'shot inbox'] } })
  assert.deepEqual(checked.problems, [])
  assert.equal(checked.options.site, 'https://design.legan.app')
  assert.deepEqual(planOf(checked).install, [])
  assert.equal(describeTask(checked), 'drive 2 steps on design.legan.app')
  assert.match(checkTask({ task: 'drive', options: { site: 'https://example.com', steps: ['open /'] } }).problems[0], /not a public Legan site\. A --site drive opens only https:\/\/design\.legan\.app or https:\/\/legan\.app/)
})

test('a site drive refuses steps that need an account, a stand-in or a token, and steps that do not parse', () => {
  assert.deepEqual(siteStepProblems(['open /', 'width 390', 'in dialog Share: click button Copy', 'film open: click button Open', 'shot x'], parseStep), [])
  for (const step of ['sign-in', 'delete-chat', 'go /inbox', 'film f: go /inbox', 'connect-computer', 'email a = b', 'server issues has x', 'fill textbox Token = {bot-token}', 'click button Send {stand-in:x}']) {
    assert.equal(siteStepProblems([step], parseStep).length, 1, step)
  }
  assert.match(siteStepProblems(['--fresh'], parseStep)[0], /unknown step/)
  assert.match(readTask({ REMOTE_TASK: 'drive', REMOTE_OPTIONS: JSON.stringify({ site: 'https://legan.app', steps: ['sign-in'] }) }, JOURNEYS).problems[0], /needs a signed-in account/)
})

test('a site drive splits at open steps, keeps the steps before the first open and the newest width in every part', () => {
  const pages = n => Array.from({ length: n }, (_, at) => [`open /p${at}`, `shot p${at}`]).flat()
  assert.deepEqual(splitSteps(['width 390', ...pages(3)], 2), [['width 390', 'open /p0', 'shot p0', 'open /p1', 'shot p1'], ['width 390', 'open /p2', 'shot p2']])
  assert.deepEqual(splitSteps(['open /a', 'width 390', 'shot a', 'open /b', 'shot b'], 2), [['open /a', 'width 390', 'shot a'], ['width 390', 'open /b', 'shot b']])
  assert.deepEqual(splitSteps(pages(2), 5).length, 2)
  assert.deepEqual(splitSteps(['shot x'], 3), [['shot x']])
  const many = pages(45)
  const parts = splitSteps(many, 3)
  assert.equal(parts.length, 3)
  assert.deepEqual(parts.flat(), many)
  assert.ok(parts.every(part => part.length >= 28 && part.length <= 32))
  assert.equal(machinesFor(pages(10), 80), 1)
  assert.equal(machinesFor(pages(45), 80), 3)
  assert.equal(machinesFor(pages(500), 80), 6)
})

test('a remote drive starts the kind of stack that its steps need, and stops it', async () => {
  for (const [steps, invitations] of [[['sign-in'], false], [['invitations-open', 'sign-in'], true]]) {
    const did = []
    const code = await drive(steps, {
      stackUp: async options => {
        did.push(options)
        return { run: 'v-fake01', seconds: 1, commit: 'abc1234567' }
      },
      run: async argv => {
        did.push(argv)
        return 0
      },
      stackDown: async run => did.push(run),
    })
    assert.equal(code, 0)
    assert.deepEqual(did, [{ build: true, twoAddresses: false, invitations }, ['v-fake01', ...steps], 'v-fake01'])
  }
})
